use std::{fmt, str::FromStr, sync::OnceLock};

use argon2::{Algorithm, Argon2, Block, Params, Version};
use zeroize::Zeroizing;

use super::PairError;

pub const WORD_COUNT: usize = 4;
const LIST: &str = include_str!("words.txt");
const LIST_LEN: usize = 2048;
const BUCKET_SECONDS: u64 = 6 * 60 * 60;
const SALT: &[u8] = b"supaterm/pair/1 rendezvous";
const M_COST_KIB: u32 = 64 * 1024;
const T_COST: u32 = 6;

fn words() -> &'static [&'static str] {
    static WORDS: OnceLock<Vec<&'static str>> = OnceLock::new();
    WORDS.get_or_init(|| LIST.lines().map(str::trim).collect())
}

pub fn bucket_at(unix_seconds: u64) -> u64 {
    unix_seconds / BUCKET_SECONDS
}

/// Four words from the BIP-39 English list, 11 bits each.
#[derive(Clone, PartialEq, Eq)]
pub struct PairingWords(Zeroizing<[u16; WORD_COUNT]>);

impl PairingWords {
    pub fn generate() -> Result<Self, PairError> {
        let mut bytes = Zeroizing::new([0u8; 2 * WORD_COUNT]);
        getrandom::fill(bytes.as_mut()).map_err(|e| PairError::Internal(e.to_string()))?;
        let mut indices = Zeroizing::new([0u16; WORD_COUNT]);
        for (index, pair) in indices.iter_mut().zip(bytes.chunks_exact(2)) {
            // 2048 divides 65536, so every word is equally likely.
            *index = u16::from_be_bytes([pair[0], pair[1]]) % LIST_LEN as u16;
        }
        Ok(Self(indices))
    }

    pub fn text(&self) -> Zeroizing<String> {
        let mut out = Zeroizing::new(String::with_capacity(40));
        for (i, index) in self.0.iter().enumerate() {
            if i > 0 {
                out.push('-');
            }
            out.push_str(words()[usize::from(*index)]);
        }
        out
    }

    /// Argon2id over the words and a six-hour UTC bucket, used as an Ed25519 seed.
    /// The bucket keeps a table of guesses from outliving six hours. Blocking.
    pub fn lookup_seed(&self, bucket: u64) -> Result<Zeroizing<[u8; 32]>, PairError> {
        let params = Params::new(M_COST_KIB, T_COST, 1, Some(32))
            .map_err(|e| PairError::Internal(e.to_string()))?;
        let mut salt = SALT.to_vec();
        salt.extend_from_slice(&bucket.to_be_bytes());
        let mut memory = Zeroizing::new(vec![Block::new(); params.block_count()]);
        let mut seed = Zeroizing::new([0u8; 32]);
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into_with_memory(
                self.text().as_bytes(),
                &salt,
                seed.as_mut(),
                memory.as_mut_slice(),
            )
            .map_err(|e| PairError::Internal(e.to_string()))?;
        Ok(seed)
    }
}

impl fmt::Debug for PairingWords {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("PairingWords(<redacted>)")
    }
}

impl FromStr for PairingWords {
    type Err = PairError;

    fn from_str(s: &str) -> Result<Self, PairError> {
        let lowered = Zeroizing::new(s.to_lowercase());
        let mut indices = Zeroizing::new([0u16; WORD_COUNT]);
        let mut count = 0;
        for word in lowered
            .split(|c: char| c == '-' || c.is_whitespace())
            .filter(|w| !w.is_empty())
        {
            if count == WORD_COUNT {
                return Err(PairError::InvalidWords);
            }
            let index = words()
                .binary_search(&word)
                .map_err(|_| PairError::InvalidWords)?;
            indices[count] = index as u16;
            count += 1;
        }
        if count != WORD_COUNT {
            return Err(PairError::InvalidWords);
        }
        Ok(Self(indices))
    }
}

/// Whether `text` could be pairing words: the right count, each from the list.
pub fn looks_like_words(text: &str) -> bool {
    text.parse::<PairingWords>().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_the_sorted_bip39_english_list() {
        let list = words();
        assert_eq!(list.len(), LIST_LEN);
        assert_eq!((list[0], list[LIST_LEN - 1]), ("abandon", "zoo"));
        assert!(list.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn words_parse_however_they_are_typed() {
        let typed: PairingWords = "  Violin garden-TIGER\tlamp ".parse().unwrap();
        assert_eq!(typed.text().as_str(), "violin-garden-tiger-lamp");
        assert_eq!(typed, "violin-garden-tiger-lamp".parse().unwrap());
    }

    #[test]
    fn rejects_the_wrong_count_and_unknown_words() {
        for text in [
            "",
            "violin garden tiger",
            "violin garden tiger lamp zoo",
            "violin garden tiger lampp",
        ] {
            assert!(text.parse::<PairingWords>().is_err(), "{text:?}");
        }
    }

    #[test]
    fn generated_words_round_trip() {
        let generated = PairingWords::generate().unwrap();
        assert_eq!(generated, generated.text().parse().unwrap());
    }

    #[test]
    fn the_lookup_seed_depends_on_the_words_and_the_bucket() {
        let words: PairingWords = "violin-garden-tiger-lamp".parse().unwrap();
        let other: PairingWords = "violin-garden-tiger-lake".parse().unwrap();
        let seed = words.lookup_seed(7).unwrap();
        assert_eq!(*seed, *words.lookup_seed(7).unwrap());
        assert_ne!(*seed, *words.lookup_seed(8).unwrap());
        assert_ne!(*seed, *other.lookup_seed(7).unwrap());
    }

    #[test]
    fn buckets_last_six_hours() {
        assert_eq!(bucket_at(21_599), 0);
        assert_eq!(bucket_at(21_600), 1);
    }
}

use std::fmt;
use std::str::FromStr;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use argon2::{Algorithm, Argon2, Block, Params, Version};
use iroh::SecretKey;
use zeroize::Zeroizing;

pub const WORDS: usize = 5;
// The BIP-39 English list (MIT, github.com/bitcoin/bips): 2048 words, 11 bits each.
const LIST: &str = include_str!("words.txt");
const LIST_LEN: usize = 2048;
const SALT: &[u8] = b"supaterm/pair/1 rendezvous";
const MEMORY_KIB: u32 = 64 * 1024;
const PASSES: u32 = 6;
const BUCKET_SECONDS: u64 = 6 * 60 * 60;
// A code lives five minutes, and two clocks may disagree by as much again.
const BUCKET_MARGIN_SECONDS: u64 = 10 * 60;

fn words() -> &'static [&'static str] {
    static WORDS: OnceLock<Vec<&'static str>> = OnceLock::new();
    WORDS.get_or_init(|| LIST.lines().collect())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct InvalidCode;

/// A one-time pairing code such as `violin-garden-tiger-lamp-zoo`: 55 bits from the system's
/// random source. Wiped when dropped, and left out of `Debug`.
#[derive(Clone, PartialEq, Eq)]
pub struct PairingCode(Zeroizing<[u16; WORDS]>);

impl PairingCode {
    pub fn generate() -> Self {
        let mut bytes = Zeroizing::new([0u8; 2 * WORDS]);
        getrandom::fill(bytes.as_mut()).expect("the system has a random source");
        let mut indices = Zeroizing::new([0u16; WORDS]);
        for (index, pair) in indices.iter_mut().zip(bytes.chunks_exact(2)) {
            *index = u16::from_be_bytes([pair[0], pair[1]]) % LIST_LEN as u16;
        }
        Self(indices)
    }

    pub fn text(&self) -> Zeroizing<String> {
        let mut text = Zeroizing::new(String::with_capacity(48));
        for (position, index) in self.0.iter().enumerate() {
            if position > 0 {
                text.push('-');
            }
            text.push_str(words()[usize::from(*index)]);
        }
        text
    }

    /// The identity both devices derive from the whole code and a time bucket. The device showing
    /// the code is reachable under it, and nobody without the code can compute it. Blocks for a
    /// fraction of a second, which is the cost of every guess at the code.
    pub fn rendezvous_key(&self, bucket: u64) -> SecretKey {
        let params = Params::new(MEMORY_KIB, PASSES, 1, Some(32)).expect("argon2 parameters");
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
            .expect("argon2 accepts these lengths");
        SecretKey::from_bytes(&seed)
    }
}

impl fmt::Display for PairingCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.text())
    }
}

impl fmt::Debug for PairingCode {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("PairingCode(<redacted>)")
    }
}

impl FromStr for PairingCode {
    type Err = InvalidCode;

    fn from_str(text: &str) -> Result<Self, InvalidCode> {
        let lowered = Zeroizing::new(text.to_lowercase());
        let mut indices = Zeroizing::new([0u16; WORDS]);
        let mut count = 0;
        for word in lowered
            .split(|character: char| character == '-' || character.is_whitespace())
            .filter(|word| !word.is_empty())
        {
            let index = words()
                .binary_search(&word)
                .ok()
                .filter(|_| count < WORDS)
                .ok_or(InvalidCode)?;
            indices[count] = index as u16;
            count += 1;
        }
        if count == WORDS {
            Ok(Self(indices))
        } else {
            Err(InvalidCode)
        }
    }
}

pub(crate) fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

/// The bucket a code is offered under. Keys differ between buckets, so work spent guessing codes
/// in one six-hour window is worth nothing in the next.
pub(crate) fn bucket(unix_seconds: u64) -> u64 {
    unix_seconds / BUCKET_SECONDS
}

/// Every bucket a code this clock could still accept may have been offered under.
pub(crate) fn nearby_buckets(unix_seconds: u64) -> Vec<u64> {
    let current = bucket(unix_seconds);
    let into = unix_seconds % BUCKET_SECONDS;
    let mut buckets = vec![current];
    if into < BUCKET_MARGIN_SECONDS {
        buckets.extend(current.checked_sub(1));
    }
    if BUCKET_SECONDS - into <= BUCKET_MARGIN_SECONDS {
        buckets.push(current + 1);
    }
    buckets
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(text: &str) -> PairingCode {
        text.parse().expect(text)
    }

    #[test]
    fn the_list_is_the_bip39_english_list() {
        let words = words();
        assert_eq!(words.len(), LIST_LEN);
        assert_eq!((words[0], words[LIST_LEN - 1]), ("abandon", "zoo"));
        assert!(words.is_sorted_by(|left, right| left < right));
        assert!(
            words
                .iter()
                .all(|word| word.bytes().all(|byte| byte.is_ascii_lowercase()))
        );
    }

    #[test]
    fn a_code_reads_back_however_it_is_typed() {
        let generated = PairingCode::generate();
        assert_eq!(generated.to_string().split('-').count(), WORDS);
        assert_eq!(code(&generated.to_string()), generated);
        assert_ne!(PairingCode::generate(), generated);
        let typed = code("  Violin garden-TIGER\t-  lamp zoo\n");
        assert_eq!(typed.to_string(), "violin-garden-tiger-lamp-zoo");
        assert!(!format!("{typed:?}").contains("violin"));
    }

    #[test]
    fn text_that_is_not_five_list_words_is_refused() {
        for text in [
            "",
            "violin-garden-tiger-lamp",
            "violin-garden-tiger-lamp-zoo-zoo",
            "violin-garden-tiger-lamp-zoos",
            "https://example.com/pair#token=abc",
        ] {
            assert_eq!(text.parse::<PairingCode>(), Err(InvalidCode), "{text}");
        }
    }

    #[test]
    fn the_rendezvous_key_depends_on_every_word_and_the_bucket() {
        let key = |text: &str, bucket| code(text).rendezvous_key(bucket).public().to_string();
        let expected = key("violin-garden-tiger-lamp-zoo", 1234);
        assert_eq!(
            expected,
            "c04ec55ee492d3edc4ee15794c81eef6aee51ca0cf2954af7e8d2cce617081de"
        );
        assert_eq!(key("VIOLIN GARDEN TIGER LAMP ZOO", 1234), expected);
        assert_ne!(key("violin-garden-tiger-lamp-zone", 1234), expected);
        assert_ne!(key("violin-garden-tiger-lamp-zoo", 1235), expected);
    }

    #[test]
    fn a_claim_looks_in_every_bucket_its_code_could_be_offered_under() {
        let boundary = 1234 * BUCKET_SECONDS;
        assert_eq!(nearby_buckets(boundary + BUCKET_SECONDS / 2), [1234]);
        assert_eq!(nearby_buckets(boundary), [1234, 1233]);
        assert_eq!(nearby_buckets(boundary - 1), [1233, 1234]);
        assert_eq!(nearby_buckets(0), [0]);
        for offered in [boundary - BUCKET_MARGIN_SECONDS, boundary - 1, boundary] {
            for skew in 0..=BUCKET_MARGIN_SECONDS {
                for claimed in [offered - skew, offered + skew] {
                    assert!(
                        nearby_buckets(claimed).contains(&bucket(offered)),
                        "offered at {offered}, claimed at {claimed}"
                    );
                }
            }
        }
    }
}

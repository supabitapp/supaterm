use std::fmt;

const DELIMITER: &[u8] = b"\r\n\r\n";
const LINE_ENDING: &[u8] = b"\r\n";
const HEADER_LIMIT: usize = 16 * 1024;
const CHUNK_LINE_LIMIT: usize = 1024;
const RESPONSE_HEADER_LIMIT: usize = 64 * 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GuardError {
    InvalidHeader,
    HeadersTooLarge,
    InvalidRequestTarget,
    MisdirectedHost,
    AmbiguousBody,
    UnsupportedBody,
    InvalidLength,
    UpgradeNeedsFreshConnection,
    ChunkLineTooLarge,
    InvalidChunk,
    TrailersTooLarge,
    ResponseHeadersTooLarge,
    InvalidResponse,
    Truncated,
}

impl fmt::Display for GuardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidHeader => "invalid HTTP header",
            Self::HeadersTooLarge => "HTTP headers too large",
            Self::InvalidRequestTarget => "invalid HTTP request target",
            Self::MisdirectedHost => "misdirected HTTP Host",
            Self::AmbiguousBody => "ambiguous HTTP body",
            Self::UnsupportedBody => "unsupported HTTP body",
            Self::InvalidLength => "invalid HTTP length",
            Self::UpgradeNeedsFreshConnection => "upgrade requires a fresh connection",
            Self::ChunkLineTooLarge => "HTTP chunk line too large",
            Self::InvalidChunk => "invalid HTTP chunk",
            Self::TrailersTooLarge => "HTTP trailers too large",
            Self::ResponseHeadersTooLarge => "HTTP response headers too large",
            Self::InvalidResponse => "invalid HTTP response",
            Self::Truncated => "truncated HTTP request",
        })
    }
}

impl std::error::Error for GuardError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Headers,
    Body,
    ChunkSize,
    Chunk,
    ChunkCrlf,
    Trailers,
    Upgrade,
    Opaque,
}

/// Validates the HTTP/1.1 requests a loopback client sends before they enter the tunnel.
///
/// Browsers attach cookies by host, not port, and any page can aim a request at a loopback
/// port, so every request must name this listener's authority and leaves without cookies.
#[derive(Debug)]
pub struct HostGuard {
    authority: String,
    phase: Phase,
    buffered: Vec<u8>,
    response: Vec<u8>,
    remaining: u64,
    requests: u64,
}

impl HostGuard {
    pub fn new(authority: impl Into<String>) -> Self {
        Self {
            authority: authority.into(),
            phase: Phase::Headers,
            buffered: Vec::new(),
            response: Vec::new(),
            remaining: 0,
            requests: 0,
        }
    }

    pub fn awaiting_upgrade(&self) -> bool {
        self.phase == Phase::Upgrade
    }

    /// Accepts request bytes and appends the bytes that may enter the tunnel to `out`.
    pub fn push(&mut self, bytes: &[u8], out: &mut Vec<u8>) -> Result<(), GuardError> {
        self.buffered.extend_from_slice(bytes);
        self.forward(out)
    }

    /// Reads the response to a pending upgrade. Once it settles, the next `push` releases the
    /// request bytes held behind it.
    pub fn observe_response(&mut self, bytes: &[u8]) -> Result<(), GuardError> {
        if self.phase != Phase::Upgrade {
            return Ok(());
        }
        self.response.extend_from_slice(bytes);
        loop {
            let Some(end) = find(&self.response, DELIMITER) else {
                if self.response.len() > RESPONSE_HEADER_LIMIT {
                    return Err(GuardError::ResponseHeadersTooLarge);
                }
                return Ok(());
            };
            if end + 4 > RESPONSE_HEADER_LIMIT {
                return Err(GuardError::ResponseHeadersTooLarge);
            }
            let status = response_status(&self.response[..end + 4])?;
            self.response.drain(..end + 4);
            if (100..200).contains(&status) && status != 101 {
                continue;
            }
            self.phase = if status == 101 {
                Phase::Opaque
            } else {
                Phase::Headers
            };
            self.response = Vec::new();
            return Ok(());
        }
    }

    /// Reports whether the client may end its side here without cutting a request short.
    pub fn finish(&self) -> Result<(), GuardError> {
        if self.buffered.is_empty() && matches!(self.phase, Phase::Headers | Phase::Opaque) {
            Ok(())
        } else {
            Err(GuardError::Truncated)
        }
    }

    fn take(&mut self, count: usize, out: &mut Vec<u8>) {
        out.extend_from_slice(&self.buffered[..count]);
        self.buffered.drain(..count);
    }

    fn forward(&mut self, out: &mut Vec<u8>) -> Result<(), GuardError> {
        while !self.buffered.is_empty() {
            match self.phase {
                Phase::Opaque => {
                    out.append(&mut self.buffered);
                }
                Phase::Upgrade => return Ok(()),
                Phase::Headers => {
                    let Some(end) = find(&self.buffered, DELIMITER) else {
                        if self.buffered.len() > HEADER_LIMIT {
                            return Err(GuardError::HeadersTooLarge);
                        }
                        return Ok(());
                    };
                    if end + 4 > HEADER_LIMIT {
                        return Err(GuardError::HeadersTooLarge);
                    }
                    let head = self.read_head(end)?;
                    self.remaining = head.length;
                    self.phase = if head.upgrade {
                        if self.requests != 0 || head.length != 0 || head.chunked {
                            return Err(GuardError::UpgradeNeedsFreshConnection);
                        }
                        Phase::Upgrade
                    } else if head.chunked {
                        Phase::ChunkSize
                    } else if head.length > 0 {
                        Phase::Body
                    } else {
                        Phase::Headers
                    };
                    self.requests += 1;
                    match head.without_cookies {
                        Some(rewritten) => {
                            out.extend_from_slice(&rewritten);
                            self.buffered.drain(..end + 4);
                        }
                        None => self.take(end + 4, out),
                    }
                }
                Phase::Body | Phase::Chunk => {
                    let count = self.remaining.min(self.buffered.len() as u64) as usize;
                    self.remaining -= count as u64;
                    self.take(count, out);
                    if self.remaining == 0 {
                        self.phase = if self.phase == Phase::Body {
                            Phase::Headers
                        } else {
                            Phase::ChunkCrlf
                        };
                    }
                }
                Phase::ChunkSize => {
                    let Some(end) = find(&self.buffered, LINE_ENDING) else {
                        if self.buffered.len() > CHUNK_LINE_LIMIT {
                            return Err(GuardError::ChunkLineTooLarge);
                        }
                        return Ok(());
                    };
                    if end + 2 > CHUNK_LINE_LIMIT {
                        return Err(GuardError::ChunkLineTooLarge);
                    }
                    let line = &self.buffered[..end];
                    let digits = line.split(|byte| *byte == b';').next().unwrap_or(line);
                    self.remaining = parse_integer(digits, 16).ok_or(GuardError::InvalidChunk)?;
                    self.take(end + 2, out);
                    self.phase = if self.remaining == 0 {
                        Phase::Trailers
                    } else {
                        Phase::Chunk
                    };
                }
                Phase::ChunkCrlf => {
                    if self.buffered.len() < 2 {
                        return Ok(());
                    }
                    if &self.buffered[..2] != LINE_ENDING {
                        return Err(GuardError::InvalidChunk);
                    }
                    self.take(2, out);
                    self.phase = Phase::ChunkSize;
                }
                Phase::Trailers => {
                    if self.buffered.len() >= 2 && &self.buffered[..2] == LINE_ENDING {
                        self.take(2, out);
                        self.phase = Phase::Headers;
                        continue;
                    }
                    let Some(end) = find(&self.buffered, DELIMITER) else {
                        if self.buffered.len() > HEADER_LIMIT {
                            return Err(GuardError::TrailersTooLarge);
                        }
                        return Ok(());
                    };
                    if end + 4 > HEADER_LIMIT {
                        return Err(GuardError::TrailersTooLarge);
                    }
                    for line in lines(&self.buffered[..end]) {
                        field(line)?;
                    }
                    self.take(end + 4, out);
                    self.phase = Phase::Headers;
                }
            }
        }
        Ok(())
    }

    fn read_head(&self, end: usize) -> Result<Head, GuardError> {
        let mut all = lines(&self.buffered[..end]);
        let request = all.next().unwrap_or_default();
        if !valid_request_line(request) {
            return Err(GuardError::InvalidRequestTarget);
        }
        let mut hosts = 0;
        let mut host_matches = false;
        let mut lengths: Vec<&[u8]> = Vec::new();
        let mut transfers: Vec<&[u8]> = Vec::new();
        let mut upgrade = false;
        let mut cookies = false;
        let mut kept: Vec<&[u8]> = vec![request];
        for line in all {
            let Some(Field { name, value }) = field(line)? else {
                continue;
            };
            match name.as_slice() {
                b"cookie" | b"cookie2" => {
                    cookies = true;
                    continue;
                }
                b"host" => {
                    hosts += 1;
                    host_matches = value == self.authority.as_bytes();
                }
                b"content-length" => lengths.push(value),
                b"transfer-encoding" => transfers.push(value),
                b"upgrade" => upgrade = true,
                _ => {}
            }
            kept.push(line);
        }
        if hosts != 1 || !host_matches {
            return Err(GuardError::MisdirectedHost);
        }
        if !lengths.is_empty() && (lengths.len() != 1 || !transfers.is_empty()) {
            return Err(GuardError::AmbiguousBody);
        }
        if !transfers.is_empty()
            && (transfers.len() != 1 || !transfers[0].eq_ignore_ascii_case(b"chunked"))
        {
            return Err(GuardError::UnsupportedBody);
        }
        let length = match lengths.first() {
            Some(value) => parse_integer(value, 10).ok_or(GuardError::InvalidLength)?,
            None => 0,
        };
        let without_cookies = cookies.then(|| {
            let mut head = kept.join(LINE_ENDING);
            head.extend_from_slice(DELIMITER);
            head
        });
        Ok(Head {
            length,
            chunked: !transfers.is_empty(),
            upgrade,
            without_cookies,
        })
    }
}

struct Head {
    length: u64,
    chunked: bool,
    upgrade: bool,
    without_cookies: Option<Vec<u8>>,
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn lines(block: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut rest = Some(block);
    std::iter::from_fn(move || {
        let current = rest?;
        match find(current, LINE_ENDING) {
            Some(end) => {
                rest = Some(&current[end + 2..]);
                Some(&current[..end])
            }
            None => {
                rest = None;
                Some(current)
            }
        }
    })
}

fn is_token(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || b"!#$%&'*+.^_`|~-".contains(&byte)
}

struct Field<'a> {
    name: Vec<u8>,
    value: &'a [u8],
}

fn field(line: &[u8]) -> Result<Option<Field<'_>>, GuardError> {
    if line.is_empty() {
        return Ok(None);
    }
    let colon = line
        .iter()
        .position(|byte| *byte == b':')
        .filter(|colon| *colon > 0)
        .ok_or(GuardError::InvalidHeader)?;
    let name = line[..colon].to_ascii_lowercase();
    if !name.iter().all(|byte| is_token(*byte)) {
        return Err(GuardError::InvalidHeader);
    }
    Ok(Some(Field {
        name,
        value: line[colon + 1..].trim_ascii(),
    }))
}

fn valid_request_line(line: &[u8]) -> bool {
    let mut parts = line.split(|byte| *byte == b' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    !method.is_empty()
        && method.iter().all(|byte| is_token(*byte))
        && target.first() == Some(&b'/')
        && target.get(1) != Some(&b'/')
        && target.iter().all(|byte| (b'!'..=b'~').contains(byte))
        && version == b"HTTP/1.1"
}

fn parse_integer(digits: &[u8], radix: u32) -> Option<u64> {
    if digits.is_empty() || digits.len() > 16 {
        return None;
    }
    let mut value: u64 = 0;
    for byte in digits {
        let digit = (*byte as char).to_digit(radix)?;
        value = value.checked_mul(radix as u64)?.checked_add(digit as u64)?;
    }
    (value <= MAX_SAFE_INTEGER).then_some(value)
}

fn response_status(head: &[u8]) -> Result<u16, GuardError> {
    let valid = head.len() >= 13
        && (head.starts_with(b"HTTP/1.1 ") || head.starts_with(b"HTTP/1.0 "))
        && head[9..12].iter().all(u8::is_ascii_digit)
        && (head[12] == b' ' || head[12..].starts_with(LINE_ENDING));
    if !valid {
        return Err(GuardError::InvalidResponse);
    }
    let status = head[9..12]
        .iter()
        .fold(0u16, |status, digit| status * 10 + (digit - b'0') as u16);
    if !(100..600).contains(&status) {
        return Err(GuardError::InvalidResponse);
    }
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHORITY: &str = "127.0.0.1:40000";

    fn request(head: &str) -> Vec<u8> {
        head.replace("{authority}", AUTHORITY).into_bytes()
    }

    fn run(input: &[u8], size: usize) -> Result<Vec<u8>, GuardError> {
        let mut guard = HostGuard::new(AUTHORITY);
        let mut out = Vec::new();
        for chunk in input.chunks(size) {
            guard.push(chunk, &mut out)?;
        }
        guard.finish()?;
        Ok(out)
    }

    #[test]
    fn strips_cookie_variants_on_every_request_without_changing_headers_or_bodies() {
        let first = request(
            "POST /upload HTTP/1.1\r\nHost: {authority}\r\nAuthorization: Bearer synthetic\r\nX-Name: caf\u{e9}\r\nContent-Length: 3\r\n",
        );
        let second =
            request("POST /next HTTP/1.1\r\nHost: {authority}\r\nTransfer-Encoding: chunked\r\n");
        let input = [
            first.as_slice(),
            b"cOoKiE: first=secret\r\nCookie: second=secret\r\nCOOKIE2: old=secret\r\n\r\nabc",
            second.as_slice(),
            b"Cookie: third=secret\r\n\r\n3\r\nxyz\r\n0\r\n\r\n",
        ]
        .concat();
        let expected = [
            first.as_slice(),
            b"\r\nabc",
            second.as_slice(),
            b"\r\n3\r\nxyz\r\n0\r\n\r\n",
        ]
        .concat();
        for size in [1, input.len()] {
            assert_eq!(run(&input, size).unwrap(), expected);
        }
    }

    #[test]
    fn waits_through_fragmented_interim_responses_before_releasing_opaque_upgrade_bytes() {
        let upgrade =
            request("GET /ws HTTP/1.1\r\nHost: {authority}\r\nUpgrade: websocket\r\n\r\n");
        let payload = b"GET /foreign HTTP/1.1\r\nHost: elsewhere.invalid\r\n\r\n";
        let mut guard = HostGuard::new(AUTHORITY);
        let mut out = Vec::new();
        guard
            .push(&[upgrade.as_slice(), payload].concat(), &mut out)
            .unwrap();
        assert_eq!(out, upgrade);
        assert!(guard.awaiting_upgrade());
        assert_eq!(guard.finish(), Err(GuardError::Truncated));
        for byte in b"HTTP/1.1 103 Early Hints\r\n\r\n" {
            guard.observe_response(&[*byte]).unwrap();
        }
        assert!(guard.awaiting_upgrade());
        for byte in b"HTTP/1.1 101 Switching Protocols\r\n\r\n" {
            guard.observe_response(&[*byte]).unwrap();
        }
        assert_eq!(out, upgrade);
        guard.push(&[], &mut out).unwrap();
        assert_eq!(out, [upgrade.as_slice(), payload].concat());
        assert_eq!(guard.finish(), Ok(()));
    }

    #[test]
    fn a_refused_upgrade_returns_to_checking_requests() {
        let upgrade =
            request("GET /ws HTTP/1.1\r\nHost: {authority}\r\nUpgrade: websocket\r\n\r\n");
        let mut guard = HostGuard::new(AUTHORITY);
        let mut out = Vec::new();
        guard.push(&upgrade, &mut out).unwrap();
        guard
            .observe_response(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n")
            .unwrap();
        assert!(!guard.awaiting_upgrade());
        assert_eq!(
            guard.push(
                b"GET / HTTP/1.1\r\nHost: elsewhere.invalid\r\n\r\n",
                &mut out
            ),
            Err(GuardError::MisdirectedHost)
        );
    }

    #[test]
    fn refuses_requests_that_could_smuggle_or_misdirect() {
        let cases: &[(&str, GuardError)] = &[
            (
                "GET / HTTP/1.1\r\nHost: elsewhere.invalid\r\n\r\n",
                GuardError::MisdirectedHost,
            ),
            ("GET / HTTP/1.1\r\n\r\n", GuardError::MisdirectedHost),
            (
                "GET / HTTP/1.1\r\nHost: {authority}\r\nHost: {authority}\r\n\r\n",
                GuardError::MisdirectedHost,
            ),
            (
                "GET //evil.invalid/ HTTP/1.1\r\nHost: {authority}\r\n\r\n",
                GuardError::InvalidRequestTarget,
            ),
            (
                "GET http://evil.invalid/ HTTP/1.1\r\nHost: {authority}\r\n\r\n",
                GuardError::InvalidRequestTarget,
            ),
            (
                "GET / HTTP/1.0\r\nHost: {authority}\r\n\r\n",
                GuardError::InvalidRequestTarget,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nContent-Length: 1\r\nContent-Length: 1\r\n\r\n",
                GuardError::AmbiguousBody,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n",
                GuardError::AmbiguousBody,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nTransfer-Encoding: gzip\r\n\r\n",
                GuardError::UnsupportedBody,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nContent-Length: -1\r\n\r\n",
                GuardError::InvalidLength,
            ),
            (
                "GET / HTTP/1.1\r\nHost: {authority}\r\nBad Header: x\r\n\r\n",
                GuardError::InvalidHeader,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
                GuardError::InvalidChunk,
            ),
            (
                "GET /a HTTP/1.1\r\nHost: {authority}\r\n\r\nGET /ws HTTP/1.1\r\nHost: {authority}\r\nUpgrade: websocket\r\n\r\n",
                GuardError::UpgradeNeedsFreshConnection,
            ),
            (
                "POST / HTTP/1.1\r\nHost: {authority}\r\nContent-Length: 5\r\n\r\nab",
                GuardError::Truncated,
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(
                run(&request(input), usize::MAX).unwrap_err(),
                *expected,
                "{input:?}"
            );
        }
        let oversized = request(&format!(
            "GET / HTTP/1.1\r\nHost: {{authority}}\r\nX-Pad: {}\r\n\r\n",
            "a".repeat(HEADER_LIMIT)
        ));
        assert_eq!(
            run(&oversized, 1024).unwrap_err(),
            GuardError::HeadersTooLarge
        );
    }

    #[test]
    fn holds_a_bounded_amount_while_a_body_streams() {
        let size = 8 * 1024 * 1024;
        let head = request(&format!(
            "POST /upload HTTP/1.1\r\nHost: {{authority}}\r\nContent-Length: {size}\r\n\r\n"
        ));
        let block = vec![7u8; 32 * 1024];
        let mut guard = HostGuard::new(AUTHORITY);
        let mut out = Vec::new();
        guard.push(&head, &mut out).unwrap();
        let mut forwarded = out.len();
        for _ in 0..size / block.len() {
            out.clear();
            guard.push(&block, &mut out).unwrap();
            assert_eq!(out.len(), block.len());
            assert!(guard.buffered.is_empty());
            forwarded += out.len();
        }
        assert_eq!(forwarded, head.len() + size);
        assert_eq!(guard.finish(), Ok(()));
    }
}

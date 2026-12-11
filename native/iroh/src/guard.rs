const HEADER_LIMIT: usize = 16 * 1024;
const RESPONSE_HEADER_LIMIT: usize = 64 * 1024;
const CHUNK_LINE_LIMIT: usize = 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Debug, PartialEq, Eq)]
pub enum GuardError {
    HeadersTooLarge,
    InvalidRequest,
    InvalidHeader,
    MisdirectedHost,
    AmbiguousBody,
    UnsupportedBody,
    InvalidLength,
    UpgradeNotFresh,
    InvalidChunk,
    InvalidResponse,
    Truncated,
}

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

/// Checks each loopback request names this doorway before its bytes enter the
/// tunnel, and keeps loopback cookies out of it. Browsers send cookies by host,
/// not port, so one from any other local server would otherwise ride along.
pub struct HostGuard {
    authority: Vec<u8>,
    phase: Phase,
    buffered: Vec<u8>,
    response: Vec<u8>,
    output: Vec<u8>,
    remaining: u64,
    requests: u64,
}

impl HostGuard {
    pub fn new(authority: &str) -> Self {
        Self {
            authority: authority.as_bytes().to_vec(),
            phase: Phase::Headers,
            buffered: Vec::new(),
            response: Vec::new(),
            output: Vec::new(),
            remaining: 0,
            requests: 0,
        }
    }

    pub fn awaiting_upgrade(&self) -> bool {
        self.phase == Phase::Upgrade
    }

    pub fn push(&mut self, bytes: &[u8]) -> Result<(), GuardError> {
        self.buffered.extend_from_slice(bytes);
        self.forward()
    }

    pub fn take_output(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.output)
    }

    pub fn finish(&self) -> Result<(), GuardError> {
        if self.buffered.is_empty() && matches!(self.phase, Phase::Headers | Phase::Opaque) {
            Ok(())
        } else {
            Err(GuardError::Truncated)
        }
    }

    /// Feeds response bytes while an upgrade is pending. Request bytes stay held
    /// until the host answers: only a 101 may turn the stream opaque.
    pub fn observe_response(&mut self, bytes: &[u8]) -> Result<(), GuardError> {
        if self.phase != Phase::Upgrade {
            return Ok(());
        }
        self.response.extend_from_slice(bytes);
        loop {
            let Some(end) = find(&self.response, b"\r\n\r\n") else {
                if self.response.len() > RESPONSE_HEADER_LIMIT {
                    return Err(GuardError::InvalidResponse);
                }
                return Ok(());
            };
            if end + 4 > RESPONSE_HEADER_LIMIT {
                return Err(GuardError::InvalidResponse);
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
            self.response.clear();
            return self.forward();
        }
    }

    fn emit(&mut self, count: usize) {
        self.output.extend(self.buffered.drain(..count));
    }

    fn forward(&mut self) -> Result<(), GuardError> {
        while !self.buffered.is_empty() {
            match self.phase {
                Phase::Opaque => self.emit(self.buffered.len()),
                Phase::Upgrade => return Ok(()),
                Phase::Headers => {
                    let Some(end) = find(&self.buffered, b"\r\n\r\n") else {
                        if self.buffered.len() > HEADER_LIMIT {
                            return Err(GuardError::HeadersTooLarge);
                        }
                        return Ok(());
                    };
                    if end + 4 > HEADER_LIMIT {
                        return Err(GuardError::HeadersTooLarge);
                    }
                    let head = self.buffered[..end].to_vec();
                    self.buffered.drain(..end + 4);
                    self.request_head(&head)?;
                }
                Phase::Body | Phase::Chunk => {
                    let count = self.remaining.min(self.buffered.len() as u64) as usize;
                    self.remaining -= count as u64;
                    self.emit(count);
                    if self.remaining == 0 {
                        self.phase = if self.phase == Phase::Body {
                            Phase::Headers
                        } else {
                            Phase::ChunkCrlf
                        };
                    }
                }
                Phase::ChunkSize => {
                    let Some(end) = find(&self.buffered, b"\r\n") else {
                        if self.buffered.len() > CHUNK_LINE_LIMIT {
                            return Err(GuardError::InvalidChunk);
                        }
                        return Ok(());
                    };
                    if end + 2 > CHUNK_LINE_LIMIT {
                        return Err(GuardError::InvalidChunk);
                    }
                    let line = &self.buffered[..end];
                    let size = line.split(|b| *b == b';').next().unwrap_or(&[]);
                    self.remaining = parse_hex(size).ok_or(GuardError::InvalidChunk)?;
                    self.emit(end + 2);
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
                    if &self.buffered[..2] != b"\r\n" {
                        return Err(GuardError::InvalidChunk);
                    }
                    self.emit(2);
                    self.phase = Phase::ChunkSize;
                }
                Phase::Trailers => {
                    if self.buffered.len() >= 2 && &self.buffered[..2] == b"\r\n" {
                        self.emit(2);
                        self.phase = Phase::Headers;
                        continue;
                    }
                    let Some(end) = find(&self.buffered, b"\r\n\r\n") else {
                        if self.buffered.len() > HEADER_LIMIT {
                            return Err(GuardError::HeadersTooLarge);
                        }
                        return Ok(());
                    };
                    if end + 4 > HEADER_LIMIT {
                        return Err(GuardError::HeadersTooLarge);
                    }
                    for line in lines(&self.buffered[..end]) {
                        let (name, _) = header(line)?;
                        if matches!(
                            name.as_slice(),
                            b"cookie"
                                | b"cookie2"
                                | b"host"
                                | b"content-length"
                                | b"transfer-encoding"
                        ) {
                            return Err(GuardError::InvalidHeader);
                        }
                    }
                    self.emit(end + 4);
                    self.phase = Phase::Headers;
                }
            }
        }
        Ok(())
    }

    fn request_head(&mut self, head: &[u8]) -> Result<(), GuardError> {
        let mut all = lines(head);
        let request = all.next().unwrap_or(&[]);
        if !valid_request_line(request) {
            return Err(GuardError::InvalidRequest);
        }
        let mut host: Vec<&[u8]> = Vec::new();
        let mut lengths: Vec<&[u8]> = Vec::new();
        let mut transfer: Vec<&[u8]> = Vec::new();
        let mut upgrade = false;
        let mut kept: Vec<&[u8]> = vec![request];
        for line in all {
            let (name, value) = header(line)?;
            match name.as_slice() {
                b"host" => host.push(value),
                b"content-length" => lengths.push(value),
                b"transfer-encoding" => transfer.push(value),
                b"upgrade" => upgrade = true,
                b"cookie" | b"cookie2" => continue,
                _ => {}
            }
            kept.push(line);
        }
        if host.len() != 1 || host[0] != self.authority.as_slice() {
            return Err(GuardError::MisdirectedHost);
        }
        if !lengths.is_empty() && (lengths.len() != 1 || !transfer.is_empty()) {
            return Err(GuardError::AmbiguousBody);
        }
        if !transfer.is_empty()
            && (transfer.len() != 1 || !transfer[0].eq_ignore_ascii_case(b"chunked"))
        {
            return Err(GuardError::UnsupportedBody);
        }
        self.remaining = match lengths.first() {
            Some(value) => parse_decimal(value).ok_or(GuardError::InvalidLength)?,
            None => 0,
        };
        let chunked = !transfer.is_empty();
        if upgrade {
            if self.requests != 0 || self.remaining != 0 || chunked {
                return Err(GuardError::UpgradeNotFresh);
            }
            self.phase = Phase::Upgrade;
        } else if chunked {
            self.phase = Phase::ChunkSize;
        } else if self.remaining > 0 {
            self.phase = Phase::Body;
        } else {
            self.phase = Phase::Headers;
        }
        self.requests += 1;
        for line in kept {
            self.output.extend_from_slice(line);
            self.output.extend_from_slice(b"\r\n");
        }
        self.output.extend_from_slice(b"\r\n");
        Ok(())
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn lines(bytes: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut rest = Some(bytes);
    std::iter::from_fn(move || {
        let current = rest?;
        match find(current, b"\r\n") {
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

fn valid_request_line(line: &[u8]) -> bool {
    let mut parts = line.splitn(3, |b| *b == b' ');
    let (Some(method), Some(target), Some(version)) = (parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    !method.is_empty()
        && method.iter().all(|b| is_token(*b))
        && target.first() == Some(&b'/')
        && target.get(1) != Some(&b'/')
        && target.iter().all(|b| (b'!'..=b'~').contains(b))
        && version == b"HTTP/1.1"
}

type Field<'a> = (Vec<u8>, &'a [u8]);

fn header(line: &[u8]) -> Result<Field<'_>, GuardError> {
    let colon = line
        .iter()
        .position(|b| *b == b':')
        .filter(|index| *index > 0)
        .ok_or(GuardError::InvalidHeader)?;
    let name = line[..colon].to_ascii_lowercase();
    if !name.iter().all(|b| is_token(*b)) {
        return Err(GuardError::InvalidHeader);
    }
    let value = &line[colon + 1..];
    let start = value
        .iter()
        .position(|b| !matches!(b, b' ' | b'\t'))
        .unwrap_or(value.len());
    let end = value
        .iter()
        .rposition(|b| !matches!(b, b' ' | b'\t'))
        .map_or(start, |index| index + 1);
    Ok((name, &value[start..end]))
}

fn parse_decimal(value: &[u8]) -> Option<u64> {
    if value.is_empty() || !value.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(value)
        .ok()?
        .parse::<u64>()
        .ok()
        .filter(|n| *n <= MAX_SAFE_INTEGER)
}

fn parse_hex(value: &[u8]) -> Option<u64> {
    if value.is_empty() || !value.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    u64::from_str_radix(std::str::from_utf8(value).ok()?, 16)
        .ok()
        .filter(|n| *n <= MAX_SAFE_INTEGER)
}

fn response_status(head: &[u8]) -> Result<u16, GuardError> {
    let valid = head.len() >= 13
        && (head.starts_with(b"HTTP/1.1 ") || head.starts_with(b"HTTP/1.0 "))
        && head[9..12].iter().all(u8::is_ascii_digit)
        && (head[12] == b' ' || head.get(12..14) == Some(b"\r\n".as_slice()));
    if !valid {
        return Err(GuardError::InvalidResponse);
    }
    let status = std::str::from_utf8(&head[9..12])
        .ok()
        .and_then(|digits| digits.parse::<u16>().ok())
        .ok_or(GuardError::InvalidResponse)?;
    if !(100..600).contains(&status) {
        return Err(GuardError::InvalidResponse);
    }
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHORITY: &str = "127.0.0.1:4100";

    fn guard() -> HostGuard {
        HostGuard::new(AUTHORITY)
    }

    fn run(input: &[u8]) -> Result<Vec<u8>, GuardError> {
        let mut guard = guard();
        guard.push(input)?;
        guard.finish()?;
        Ok(guard.take_output())
    }

    #[test]
    fn strips_cookie_variants_on_every_request_without_changing_headers_or_bodies() {
        let input = b"POST /api/a HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nCookie: a=b\r\nX-Keep:  spaced \r\nContent-Length: 5\r\n\r\nhelloGET /api/b HTTP/1.1\r\nhost: 127.0.0.1:4100\r\ncookie2: x\r\nCOOKIE: y\r\n\r\n";
        let output = run(input).unwrap();
        assert_eq!(
            String::from_utf8(output).unwrap(),
            "POST /api/a HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nX-Keep:  spaced \r\nContent-Length: 5\r\n\r\nhelloGET /api/b HTTP/1.1\r\nhost: 127.0.0.1:4100\r\n\r\n"
        );
        for trailer in ["Cookie: a=b", "Content-Length: 5"] {
            let chunked = format!(
                "POST /api/a HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n{trailer}\r\n\r\n"
            );
            assert_eq!(
                run(chunked.as_bytes()).unwrap_err(),
                GuardError::InvalidHeader,
                "{trailer}"
            );
        }
    }

    #[test]
    fn forwards_identically_when_bytes_arrive_one_at_a_time() {
        let input = b"POST /api/a HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nTransfer-Encoding: chunked\r\n\r\n5;ext=1\r\nhello\r\n0\r\nTrailer: v\r\n\r\nGET /x HTTP/1.1\r\nHost: 127.0.0.1:4100\r\n\r\n";
        let whole = run(input).unwrap();
        let mut guard = guard();
        let mut pieces = Vec::new();
        for byte in input {
            guard.push(&[*byte]).unwrap();
            pieces.extend(guard.take_output());
        }
        guard.finish().unwrap();
        assert_eq!(pieces, whole);
        assert_eq!(whole, input.to_vec());
    }

    #[test]
    fn rejects_requests_that_do_not_name_this_doorway() {
        let cases: [(&[u8], GuardError); 9] = [
            (
                b"GET / HTTP/1.1\r\nHost: 127.0.0.1:9\r\n\r\n",
                GuardError::MisdirectedHost,
            ),
            (
                b"GET / HTTP/1.1\r\nHost: localhost:4100\r\n\r\n",
                GuardError::MisdirectedHost,
            ),
            (b"GET / HTTP/1.1\r\n\r\n", GuardError::MisdirectedHost),
            (
                b"GET / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nHost: 127.0.0.1:4100\r\n\r\n",
                GuardError::MisdirectedHost,
            ),
            (
                b"GET //evil/ HTTP/1.1\r\nHost: 127.0.0.1:4100\r\n\r\n",
                GuardError::InvalidRequest,
            ),
            (
                b"GET http://evil/ HTTP/1.1\r\nHost: 127.0.0.1:4100\r\n\r\n",
                GuardError::InvalidRequest,
            ),
            (
                b"GET / HTTP/1.0\r\nHost: 127.0.0.1:4100\r\n\r\n",
                GuardError::InvalidRequest,
            ),
            (
                b"GET / HTTP/1.1\r\nHost : 127.0.0.1:4100\r\n\r\n",
                GuardError::InvalidHeader,
            ),
            (
                b"GET / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\n folded\r\n\r\n",
                GuardError::InvalidHeader,
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(run(input).unwrap_err(), expected, "{input:?}");
        }
    }

    #[test]
    fn rejects_bodies_whose_length_is_ambiguous() {
        let cases: [(&[u8], GuardError); 5] = [
            (
                b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nContent-Length: 1\r\nContent-Length: 1\r\n\r\na",
                GuardError::AmbiguousBody,
            ),
            (
                b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n",
                GuardError::AmbiguousBody,
            ),
            (
                b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nTransfer-Encoding: gzip, chunked\r\n\r\n",
                GuardError::UnsupportedBody,
            ),
            (
                b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nContent-Length: +1\r\n\r\na",
                GuardError::InvalidLength,
            ),
            (
                b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
                GuardError::InvalidChunk,
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(run(input).unwrap_err(), expected, "{input:?}");
        }
    }

    #[test]
    fn reports_a_request_cut_short() {
        let mut guard = guard();
        guard
            .push(b"POST / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nContent-Length: 4\r\n\r\nab")
            .unwrap();
        assert_eq!(guard.finish().unwrap_err(), GuardError::Truncated);
    }

    #[test]
    fn caps_header_size() {
        let mut guard = guard();
        let mut input = b"GET / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nX: ".to_vec();
        input.extend(std::iter::repeat_n(b'a', HEADER_LIMIT));
        assert_eq!(guard.push(&input).unwrap_err(), GuardError::HeadersTooLarge);
    }

    #[test]
    fn waits_through_fragmented_interim_responses_before_releasing_opaque_upgrade_bytes() {
        let mut guard = guard();
        guard
            .push(b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nUpgrade: websocket\r\n\r\nframe-1")
            .unwrap();
        assert!(guard.awaiting_upgrade());
        assert_eq!(
            guard.take_output(),
            b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nUpgrade: websocket\r\n\r\n".to_vec()
        );
        guard.push(b"frame-2").unwrap();
        assert!(guard.take_output().is_empty());
        guard.observe_response(b"HTTP/1.1 103 Early").unwrap();
        guard
            .observe_response(b" Hints\r\n\r\nHTTP/1.1 101 Switching Protocols\r\nUpgr")
            .unwrap();
        assert!(guard.awaiting_upgrade());
        guard.observe_response(b"ade: websocket\r\n\r\n").unwrap();
        assert!(!guard.awaiting_upgrade());
        assert_eq!(guard.take_output(), b"frame-1frame-2".to_vec());
        guard.push(b"\x00\x01 not http").unwrap();
        assert_eq!(guard.take_output(), b"\x00\x01 not http".to_vec());
        guard.finish().unwrap();
    }

    #[test]
    fn a_refused_upgrade_goes_back_to_checking_requests() {
        let mut guard = guard();
        guard
            .push(b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nUpgrade: websocket\r\n\r\n")
            .unwrap();
        guard.take_output();
        guard
            .observe_response(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
            .unwrap();
        assert!(!guard.awaiting_upgrade());
        assert_eq!(
            guard
                .push(b"GET / HTTP/1.1\r\nHost: evil\r\n\r\n")
                .unwrap_err(),
            GuardError::MisdirectedHost
        );
    }

    #[test]
    fn an_upgrade_must_open_its_connection() {
        let mut guard = guard();
        guard
            .push(b"GET / HTTP/1.1\r\nHost: 127.0.0.1:4100\r\n\r\n")
            .unwrap();
        assert_eq!(
            guard
                .push(b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nUpgrade: websocket\r\n\r\n")
                .unwrap_err(),
            GuardError::UpgradeNotFresh
        );
    }

    #[test]
    fn rejects_a_response_that_is_not_http() {
        let mut guard = guard();
        guard
            .push(b"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:4100\r\nUpgrade: websocket\r\n\r\n")
            .unwrap();
        assert_eq!(
            guard
                .observe_response(b"SSH-2.0 hello\r\n\r\n")
                .unwrap_err(),
            GuardError::InvalidResponse
        );
    }
}

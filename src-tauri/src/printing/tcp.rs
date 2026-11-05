//! Raw TCP delivery to ESC/POS printers on port 9100. Blocking calls are fine
//! here: this runs on the Tauri command thread, never the UI thread.

use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const IO_TIMEOUT: Duration = Duration::from_secs(8);

pub fn send(host: &str, port: u16, bytes: &[u8]) -> Result<(), String> {
    let addr = (host, port)
        .to_socket_addrs()
        .map_err(|e| format!("cannot resolve printer host {host}: {e}"))?
        .next()
        .ok_or_else(|| format!("no address for printer host {host}"))?;
    let mut stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
        .map_err(|e| format!("printer unreachable at {host}:{port}: {e}"))?;
    stream
        .set_write_timeout(Some(IO_TIMEOUT))
        .map_err(|e| e.to_string())?;
    stream
        .write_all(bytes)
        .map_err(|e| format!("printer write failed: {e}"))?;
    stream.flush().map_err(|e| format!("printer flush failed: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unreachable_host_errors_without_panicking() {
        // Port 1 on loopback refuses instantly.
        let result = send("127.0.0.1", 1, &[0x1B, b'@']);
        assert!(result.is_err());
    }

    #[test]
    fn bad_hostname_errors() {
        let result = send("no-such-printer.local.", 9100, b"x");
        assert!(result.is_err());
    }
}

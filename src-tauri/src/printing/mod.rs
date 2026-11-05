//! ESC/POS printing: byte rendering, TCP transport, and the durable queue.
//! Network (port 9100) is the v1 transport; the register enqueues jobs and
//! the worker delivers them, so printing never blocks a sale.

pub mod escpos;
pub mod tcp;

pub use escpos::{render_ticket, TicketLine};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJob {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub status: String,
    pub attempts: i64,
    #[serde(default)]
    pub next_retry_at: Option<i64>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub ref_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterConfig {
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default = "default_width")]
    pub width: usize,
}

fn default_port() -> u16 {
    9100
}

fn default_width() -> usize {
    42
}

impl PrinterConfig {
    /// Parse the kv `printer:v1` payload; None when absent or hostless
    /// (no printer configured = queue stays untouched).
    pub fn from_kv(raw: Option<String>) -> Option<PrinterConfig> {
        let value: serde_json::Value = serde_json::from_str(&raw?).ok()?;
        let host = value.get("host")?.as_str()?.trim().to_string();
        if host.is_empty() {
            return None;
        }
        Some(PrinterConfig {
            port: value
                .get("port")
                .and_then(|p| p.as_u64())
                .map(|p| p as u16)
                .unwrap_or_else(default_port),
            width: value
                .get("width")
                .and_then(|w| w.as_u64())
                .map(|w| w as usize)
                .filter(|w| (24..=80).contains(w))
                .unwrap_or_else(default_width),
            host,
        })
    }
}

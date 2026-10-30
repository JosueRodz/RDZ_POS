//! Printing stub — ESC/POS over USB and network (one kitchen printer in v1).
//! Implementation is deliberately out of scaffold scope; the register calls
//! through this trait so the UI never depends on the transport directly.

#![allow(dead_code)]

pub struct PrintJob {
    pub title: String,
    pub body: String,
}

#[derive(Debug, PartialEq)]
pub enum PrintError {
    NotImplemented,
}

pub trait ReceiptPrinter {
    fn print_receipt(&self, job: &PrintJob) -> Result<(), PrintError>;
    fn print_kitchen_ticket(&self, job: &PrintJob) -> Result<(), PrintError>;
}

pub struct EscPosPrinter;

impl ReceiptPrinter for EscPosPrinter {
    fn print_receipt(&self, _job: &PrintJob) -> Result<(), PrintError> {
        Err(PrintError::NotImplemented)
    }

    fn print_kitchen_ticket(&self, _job: &PrintJob) -> Result<(), PrintError> {
        Err(PrintError::NotImplemented)
    }
}

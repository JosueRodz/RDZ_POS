//! Customer receipt logo: stored original + 1-bit raster derivatives under
//! `<app_data>/receipt-logo/` (see docs/pos-receipt-logo-upload-plan.md).
//!
//! Derivatives are stored as `[width_u16_le][height_u16_le][packed bits…]`
//! (368-dot for 80mm paper, 246-dot for 58mm), Floyd–Steinberg dithered.

use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader};

use super::escpos::{pack_1bit, LogoBitmap};

pub const LOGO_DIR_NAME: &str = "receipt-logo";
const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_DIMENSION: u32 = 4096;
const WIDTH_80: u32 = 368;
const WIDTH_58: u32 = 246;
/// Height cap at 80mm width; 58mm scales proportionally.
const MAX_HEIGHT_80: u32 = 460;

const DERIVATIVE_80: &str = "logo-80.bin";
const DERIVATIVE_58: &str = "logo-58.bin";
const ORIGINALS: &[&str] = &["original.png", "original.jpg"];

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogoInfo {
    pub has_logo: bool,
    /// Small PNG data URL of the original for the settings preview.
    pub preview_data_url: Option<String>,
}

fn read_original(dir: &Path) -> Option<PathBuf> {
    ORIGINALS.iter().map(|n| dir.join(n)).find(|p| p.exists())
}

/// Validate + store a customer logo from a PNG/JPG path, generating both
/// 1-bit derivatives. Errors are plain messages surfaced as toasts.
pub fn save_logo_from_path(dir: &Path, source: &Path) -> Result<LogoInfo, String> {
    let ext = source
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "png" && ext != "jpg" && ext != "jpeg" {
        return Err("Logo must be a PNG or JPG image".into());
    }
    let meta = std::fs::metadata(source).map_err(|e| e.to_string())?;
    if meta.len() > MAX_FILE_BYTES {
        return Err("Logo file is too large (max 10 MB)".into());
    }
    let mut reader = ImageReader::open(source).map_err(|e| e.to_string())?;
    reader.set_format(match ext.as_str() {
        "png" => ImageFormat::Png,
        _ => ImageFormat::Jpeg,
    });
    let img = reader.decode().map_err(|e| format!("Could not read logo image: {e}"))?;
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return Err("Logo image is empty".into());
    }
    if w > MAX_DIMENSION || h > MAX_DIMENSION {
        return Err("Logo image is too large (max 4096×4096)".into());
    }

    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Replace any previous original, then write derivatives.
    for name in ORIGINALS {
        let _ = std::fs::remove_file(dir.join(name));
    }
    let bytes = std::fs::read(source).map_err(|e| e.to_string())?;
    let original_name = if ext == "png" { "original.png" } else { "original.jpg" };
    std::fs::write(dir.join(original_name), &bytes).map_err(|e| e.to_string())?;

    for (target_w, file) in [(WIDTH_80, DERIVATIVE_80), (WIDTH_58, DERIVATIVE_58)] {
        let (data, bw, bh) = rasterize(&img, target_w);
        let mut out = Vec::with_capacity(4 + data.len());
        out.extend_from_slice(&bw.to_le_bytes());
        out.extend_from_slice(&bh.to_le_bytes());
        out.extend_from_slice(&data);
        std::fs::write(dir.join(file), out).map_err(|e| e.to_string())?;
    }
    Ok(info(dir))
}

pub fn remove_logo(dir: &Path) -> Result<(), String> {
    for name in [DERIVATIVE_80, DERIVATIVE_58, "original.png", "original.jpg"] {
        let path = dir.join(name);
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn load_logo_bitmap(dir: &Path, wide: bool) -> Option<LogoBitmap> {
    let path = dir.join(if wide { DERIVATIVE_80 } else { DERIVATIVE_58 });
    let raw = std::fs::read(path).ok()?;
    if raw.len() < 4 {
        return None;
    }
    let width = u16::from_le_bytes([raw[0], raw[1]]);
    let height = u16::from_le_bytes([raw[2], raw[3]]);
    if width == 0 || height == 0 {
        return None;
    }
    let expected = (width.div_ceil(8) as usize) * (height as usize);
    if raw.len() - 4 != expected {
        return None;
    }
    Some(LogoBitmap { data: raw[4..].to_vec(), width, height })
}

pub fn info(dir: &Path) -> LogoInfo {
    match read_original(dir) {
        Some(path) => LogoInfo { has_logo: true, preview_data_url: preview_data_url(&path) },
        None => LogoInfo { has_logo: false, preview_data_url: None },
    }
}

fn preview_data_url(path: &Path) -> Option<String> {
    let img = image::open(path).ok()?;
    let (w, h) = img.dimensions();
    let thumb = if w.max(h) > 512 {
        img.resize(512, 512, image::imageops::FilterType::Lanczos3)
    } else {
        img
    };
    let mut png = Vec::new();
    thumb.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64_encode(&png)))
}

/// Resize to `target_w` (height capped proportionally), flatten alpha onto
/// white, grayscale + Floyd–Steinberg dither, pack 1-bit MSB row-major.
pub fn rasterize(img: &DynamicImage, target_w: u32) -> (Vec<u8>, u16, u16) {
    let (sw, sh) = img.dimensions();
    let max_h = MAX_HEIGHT_80 * target_w / WIDTH_80;
    let mut width = target_w;
    let mut height = ((sh as u64 * target_w as u64) / sw.max(1) as u64).max(1) as u32;
    if height > max_h {
        height = max_h;
        width = (((sw as u64 * max_h as u64) / sh.max(1) as u64).max(1)) as u32;
    }
    let resized = img.resize_exact(width, height, image::imageops::FilterType::Lanczos3);
    let rgba = resized.to_rgba8();
    let (w, h) = (width as usize, height as usize);
    // Flatten alpha onto white, then dither in f32 space.
    let mut gray: Vec<f32> = rgba
        .pixels()
        .map(|p| {
            let a = p[3] as f32 / 255.0;
            let r = p[0] as f32 * a + 255.0 * (1.0 - a);
            let g = p[1] as f32 * a + 255.0 * (1.0 - a);
            let b = p[2] as f32 * a + 255.0 * (1.0 - a);
            0.2126 * r + 0.7152 * g + 0.0722 * b
        })
        .collect();
    let mut pixels = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let old = gray[i];
            let black = old < 128.0;
            pixels[i] = black;
            let err = old - if black { 0.0 } else { 255.0 };
            let distribute = |gray: &mut Vec<f32>, nx: i64, ny: i64, weight: f32| {
                if nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h {
                    let ni = ny as usize * w + nx as usize;
                    gray[ni] += err * weight;
                }
            };
            distribute(&mut gray, x as i64 + 1, y as i64, 7.0 / 16.0);
            distribute(&mut gray, x as i64 - 1, y as i64 + 1, 3.0 / 16.0);
            distribute(&mut gray, x as i64, y as i64 + 1, 5.0 / 16.0);
            distribute(&mut gray, x as i64 + 1, y as i64 + 1, 1.0 / 16.0);
        }
    }
    (pack_1bit(&pixels, w), width as u16, height as u16)
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn solid(w: u32, h: u32, px: Rgba<u8>) -> DynamicImage {
        DynamicImage::ImageRgba8(RgbaImage::from_pixel(w, h, px))
    }

    #[test]
    fn rasterize_black_is_all_ones_white_is_all_zeroes() {
        let (data, w, h) = rasterize(&solid(100, 50, Rgba([0, 0, 0, 255])), 368);
        assert_eq!((w, h), (368, 184));
        assert!(data.iter().all(|b| b & 0xF0 == 0xF0)); // padding bits at row end are 0
        let (data, _, _) = rasterize(&solid(100, 50, Rgba([255, 255, 255, 255])), 368);
        assert!(data.iter().all(|b| *b == 0));
    }

    #[test]
    fn rasterize_flattens_transparency_onto_white() {
        let (data, _, _) = rasterize(&solid(40, 40, Rgba([0, 0, 0, 0])), 246);
        assert!(data.iter().all(|b| *b == 0));
    }

    #[test]
    fn rasterize_caps_tall_logos() {
        let (_, w, h) = rasterize(&solid(50, 500, Rgba([0, 0, 0, 255])), 368);
        assert_eq!(h, 460);
        assert!(w < 368);
    }

    #[test]
    fn save_load_round_trip_and_remove() {
        let root = std::env::temp_dir().join(format!("rdz-logo-test-{}", uuid::Uuid::new_v4()));
        let dir = root.join("receipt-logo");
        let src = root.join("src.png");
        std::fs::create_dir_all(&root).unwrap();
        solid(80, 40, Rgba([10, 10, 10, 255]))
            .save(&src)
            .unwrap();

        let saved = save_logo_from_path(&dir, &src).unwrap();
        assert!(saved.has_logo);
        assert!(saved.preview_data_url.unwrap().starts_with("data:image/png;base64,"));

        let wide = load_logo_bitmap(&dir, true).unwrap();
        assert_eq!(wide.width, 368);
        let narrow = load_logo_bitmap(&dir, false).unwrap();
        assert_eq!(narrow.width, 246);

        remove_logo(&dir).unwrap();
        assert!(load_logo_bitmap(&dir, true).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_rejects_bad_extension_and_missing_file() {
        let root = std::env::temp_dir().join(format!("rdz-logo-test-{}", uuid::Uuid::new_v4()));
        let dir = root.join("receipt-logo");
        std::fs::create_dir_all(&root).unwrap();
        let txt = root.join("notes.txt");
        std::fs::write(&txt, b"hello").unwrap();
        assert!(save_logo_from_path(&dir, &txt).is_err());
        assert!(save_logo_from_path(&dir, &root.join("missing.png")).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }
}

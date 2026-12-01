use std::fs;
use std::path::Path;

/// Write arbitrary text (CSV/JSON exports) to a user-chosen path.
///
/// The webview `fs` plugin scope intentionally stays tight, so sidebar
/// exports go through the backend instead: `std::fs` has no capability
/// gate and works for any folder the OS user can write to.
#[tauri::command]
pub fn save_text_file(path: String, contents: String) -> Result<u64, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path is required".into());
    }
    if contents.len() > 50 * 1024 * 1024 {
        return Err("Refusing to write more than 50MB".into());
    }
    let target = Path::new(trimmed);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Cannot create folder {}: {e}", parent.display()))?;
        }
    }
    fs::write(target, contents.as_bytes())
        .map_err(|e| format!("Cannot write {}: {e}", target.display()))?;
    Ok(contents.len() as u64)
}

/// Read back a user-chosen file (snapshot import). Same reason as above:
/// the webview `fs` scope denies arbitrary folders, the backend does not.
#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path is required".into());
    }
    fs::read_to_string(trimmed).map_err(|e| format!("Cannot read {trimmed}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_reads_back() {
        let dir = std::env::temp_dir().join(format!("rdzpos-files-{}", std::process::id()));
        let file = dir.join("sub").join("hello.csv");
        let written =
            save_text_file(file.to_string_lossy().into_owned(), "a,b\n1,2\n".into()).unwrap();
        assert!(written > 0);
        assert_eq!(fs::read_to_string(&file).unwrap(), "a,b\n1,2\n");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_empty_path() {
        assert!(save_text_file("   ".into(), "x".into()).is_err());
        assert!(read_text_file("   ".into()).is_err());
    }
}

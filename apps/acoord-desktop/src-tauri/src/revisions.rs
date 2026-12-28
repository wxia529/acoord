use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Track native file-dialog documents without exposing filesystem paths to the webview.
#[derive(Default)]
pub struct Revisions(Mutex<HashMap<PathBuf, u64>>);

fn fingerprint(bytes: &[u8]) -> u64 {
  let mut hash = DefaultHasher::new();
  bytes.hash(&mut hash);
  hash.finish()
}

fn key(path: &Path) -> PathBuf {
  path.canonicalize().unwrap_or_else(|_| path.to_owned())
}

impl Revisions {
  pub fn remember(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
    let digest = fingerprint(bytes);
    self.0.lock().map_err(|_| io::Error::other("File history unavailable"))?
      .insert(key(path), digest);
    Ok(())
  }

  pub fn check(&self, path: &Path) -> io::Result<()> {
    let previous = self.0.lock().map_err(|_| io::Error::other("File history unavailable"))?
      .get(&key(path)).copied();
    if let Some(expected) = previous {
      if std::fs::read(path).map(|bytes| fingerprint(&bytes)).ok() != Some(expected) {
        return Err(io::Error::other("File changed outside ACoord. Save to another name or reopen it."));
      }
    }
    Ok(())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn detects_equal_size_edits_and_deletion() {
    let db = Revisions::default();
    let path = std::env::temp_dir().join(format!("acoord-revision-{}", std::process::id()));
    let mut file = std::fs::File::create_new(&path).unwrap();
    use std::io::Write;
    file.write_all(b"before").unwrap();
    drop(file);
    db.check(&path).unwrap();
    db.remember(&path, b"before").unwrap();
    db.check(&path).unwrap();
    std::fs::write(&path, b"edited").unwrap();
    assert!(db.check(&path).is_err());
    db.remember(&path, b"edited").unwrap();
    db.check(&path).unwrap();
    std::fs::remove_file(&path).unwrap();
    assert!(db.check(&path).is_err());
  }
}

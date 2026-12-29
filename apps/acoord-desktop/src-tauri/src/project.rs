use super::Revisions;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::collections::HashMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, State};
use tempfile::NamedTempFile;

const RECENT_LIMIT: usize = 8;
const PROJECT_LIMIT: usize = 10000;

#[derive(serde::Serialize)]
pub struct Entry {
  name: String,
  id: Option<usize>,
  children: Vec<Entry>,
}

#[derive(Default)]
pub struct Project {
  next: usize,
  files: HashMap<usize, PathBuf>,
  history_ids: Vec<usize>,
  recent: Vec<PathBuf>,
  history: PathBuf,
}

impl Project {
  fn load(history: PathBuf) -> Self {
    let recent = fs::read_to_string(&history)
      .unwrap_or_default()
      .lines()
      .filter_map(|line| STANDARD.decode(line).ok())
      .filter_map(|bytes| String::from_utf8(bytes).ok())
      .map(PathBuf::from)
      .filter(|path| path.is_absolute())
      .take(RECENT_LIMIT)
      .collect();
    Self {
      history,
      recent,
      ..Self::default()
    }
  }

  fn remember(&mut self, path: &Path) -> io::Result<()> {
    let path = path.canonicalize()?;
    self.recent.retain(|item| *item != path);
    self.recent.insert(0, path);
    self.recent.truncate(RECENT_LIMIT);
    self.persist()
  }

  fn persist(&self) -> io::Result<()> {
    let dir = self
      .history
      .parent()
      .ok_or_else(|| io::Error::other("Missing history folder"))?;
    fs::create_dir_all(dir)?;
    let mut pending = NamedTempFile::new_in(dir)?;
    for path in &self.recent {
      if let Some(value) = path.to_str() {
        writeln!(pending, "{}", STANDARD.encode(value))?;
      }
    }
    pending.persist(&self.history)?;
    Ok(())
  }

  fn entry(&mut self, path: PathBuf) -> Entry {
    self.next += 1;
    let name = path
      .file_name()
      .unwrap_or_default()
      .to_string_lossy()
      .into_owned();
    self.files.insert(self.next, path);
    Entry {
      name,
      id: Some(self.next),
      children: vec![],
    }
  }

  fn folder(&mut self, path: &Path, depth: usize, remaining: &mut usize) -> io::Result<Entry> {
    if depth > 32 {
      return Err(io::Error::other("Choose a less deeply nested folder"));
    }
    let mut children = vec![];
    for item in fs::read_dir(path)? {
      let item = item?;
      if item.file_name().to_string_lossy().starts_with('.') {
        continue;
      }
      *remaining = remaining
        .checked_sub(1)
        .ok_or_else(|| io::Error::other("Choose a smaller folder (10000 entries maximum)"))?;
      let kind = item.file_type()?;
      if kind.is_dir() {
        children.push(self.folder(&item.path(), depth + 1, remaining)?);
      } else if kind.is_file() {
        children.push(self.entry(item.path()));
      }
    }
    children.sort_by(|a, b| {
      a.id
        .is_some()
        .cmp(&b.id.is_some())
        .then_with(|| a.name.cmp(&b.name))
    });
    Ok(Entry {
      name: path
        .file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned(),
      id: None,
      children,
    })
  }

  fn resolve(&self, id: usize) -> io::Result<PathBuf> {
    let path = self
      .files
      .get(&id)
      .ok_or_else(|| io::Error::other("Unknown file selection"))?;
    if path.canonicalize()? != *path || !path.is_file() {
      return Err(io::Error::other("File changed or moved. Select it again."));
    }
    Ok(path.clone())
  }
}

#[derive(Default)]
pub struct Projects(Mutex<Option<Project>>);

impl Projects {
  pub fn entries(&self, app: &tauri::AppHandle, paths: impl Iterator<Item = PathBuf>) -> Result<Vec<Entry>, String> {
    self.access(app, |project| paths.map(|path| Ok(project.entry(path.canonicalize()?))).collect())
  }

  fn access<T>(
    &self,
    app: &tauri::AppHandle,
    action: impl FnOnce(&mut Project) -> io::Result<T>,
  ) -> Result<T, String> {
    let mut guard = self.0.lock().map_err(|_| "Project unavailable")?;
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let project = guard.get_or_insert_with(|| Project::load(dir.join("recent-v1")));
    action(project).map_err(|e| e.to_string())
  }

  pub fn remember(&self, app: &tauri::AppHandle, path: &Path) {
    if let Err(error) = self.access(app, |project| project.remember(path)) {
      eprintln!("Cannot persist recent files: {error}");
    }
  }
}

#[tauri::command]
pub async fn open_folder(
  app: tauri::AppHandle,
  state: State<'_, Projects>,
) -> Result<Option<Entry>, String> {
  let Some(folder) = rfd::AsyncFileDialog::new().pick_folder().await else {
    return Ok(None);
  };
  let root = folder.path().canonicalize().map_err(|e| e.to_string())?;
  state.access(&app, |project| {
    let mut remaining = PROJECT_LIMIT;
    let mut next = Project {
      next: project.next,
      ..Project::default()
    };
    let entry = next.folder(&root, 0, &mut remaining)?;
    project
      .files
      .retain(|id, _| project.history_ids.contains(id));
    project.files.extend(next.files);
    project.next = next.next;
    Ok(Some(entry))
  })
}

#[tauri::command]
pub fn close_folder(app: tauri::AppHandle, state: State<'_, Projects>) -> Result<(), String> {
  state.access(&app, |project| {
    project
      .files
      .retain(|id, _| project.history_ids.contains(id));
    Ok(())
  })
}

#[tauri::command]
pub fn recent_files(
  app: tauri::AppHandle,
  state: State<'_, Projects>,
) -> Result<Vec<Entry>, String> {
  state.access(&app, |project| {
    for id in project.history_ids.drain(..) {
      project.files.remove(&id);
    }
    let paths = project.recent.clone();
    let entries: Vec<_> = paths.into_iter().map(|path| project.entry(path)).collect();
    project.history_ids = entries.iter().filter_map(|entry| entry.id).collect();
    Ok(entries)
  })
}

#[tauri::command]
pub fn clear_recent(app: tauri::AppHandle, state: State<'_, Projects>) -> Result<(), String> {
  state.access(&app, |project| {
    for id in project.history_ids.drain(..) {
      project.files.remove(&id);
    }
    project.recent.clear();
    project.persist()
  })
}

#[tauri::command]
pub async fn read_selection(
  id: usize,
  app: tauri::AppHandle,
  state: State<'_, Projects>,
  db: State<'_, Revisions>,
) -> Result<tauri::ipc::Response, String> {
  let path = state.access(&app, |project| project.resolve(id))?;
  let source = path.clone();
  let bytes = tauri::async_runtime::spawn_blocking(move || -> io::Result<Vec<u8>> {
    use std::io::Read;
    let file = fs::File::open(source)?;
    let limit = 512 * 1024 * 1024;
    if file.metadata()?.len() > limit { return Err(io::Error::other("File exceeds 512 MiB")); }
    let mut bytes = Vec::new();
    file.take(limit+1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit { return Err(io::Error::other("File exceeds 512 MiB")); }
    Ok(bytes)
  }).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
  db.remember(&path, &bytes).map_err(|e| e.to_string())?;
  state.remember(&app, &path);
  Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn recent_survives_restart_and_rejects_unlisted_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sample.xyz");
    let history = dir.path().join("recent");
    fs::write(&path, "data").unwrap();
    let mut project = Project::load(history.clone());
    project.remember(&path).unwrap();
    project.remember(&path).unwrap();
    let mut restored = Project::load(history);
    assert_eq!(restored.recent, vec![path.canonicalize().unwrap()]);
    assert!(restored.resolve(1).is_err());
    let item = restored.entry(restored.recent[0].clone());
    assert_eq!(
      restored.resolve(item.id.unwrap()).unwrap(),
      path.canonicalize().unwrap()
    );
  }

  #[cfg(unix)]
  #[test]
  fn folder_skips_links_and_refuses_replaced_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("selected");
    fs::write(&path, "data").unwrap();
    std::os::unix::fs::symlink(dir.path(), dir.path().join("loop")).unwrap();
    let mut project = Project::default();
    let root = project
      .folder(&dir.path().canonicalize().unwrap(), 0, &mut 10)
      .unwrap();
    assert_eq!(root.children.len(), 1);
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(dir.path(), path).unwrap();
    assert!(project.resolve(root.children[0].id.unwrap()).is_err());
  }
}

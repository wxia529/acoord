#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
mod native_windows;
use native_windows::{close_view, detach_view, move_view, view_displays};
mod project;
use project::{Projects, close_folder, open_folder, recent_files, clear_recent, read_selection};
mod revisions;
use revisions::Revisions;
use base64::{engine::general_purpose::STANDARD, Engine};
use rfd::{AsyncFileDialog, AsyncMessageDialog, MessageButtons, MessageDialogResult};
use std::io::{self, Write};
use std::path::Path;
use tempfile::NamedTempFile;

#[tauri::command]
async fn open_file(app: tauri::AppHandle, projects: tauri::State<'_, Projects>) -> Result<Vec<project::Entry>, String> {
  let files = AsyncFileDialog::new().set_title("Open files").pick_files().await.unwrap_or_default();
  projects.entries(&app, files.into_iter().map(|file| file.path().to_owned()))
}

// Buffer Finder events until the main window has registered its listener.
#[derive(Default)]
struct Incoming(std::sync::Mutex<Vec<std::path::PathBuf>>);

#[tauri::command]
fn startup_files(app: tauri::AppHandle, projects: tauri::State<'_, Projects>) -> Result<Vec<project::Entry>, String> {
  let state = app.state::<Incoming>();
  let paths = std::mem::take(&mut *state.0.lock().map_err(|_| "Incoming files unavailable")?);
  projects.entries(&app, paths.into_iter().filter(|path| path.is_file()))
}

fn write_atomic(path: &Path, data: &[u8], db: &Revisions) -> io::Result<()> {
  let directory = path
    .parent()
    .ok_or_else(|| io::Error::other("Missing destination folder"))?;
  let mut pending = NamedTempFile::new_in(directory)?;
  pending.write_all(data)?;
  pending.as_file().sync_all()?;
  db.check(path)?;
  pending.persist(path)?;
  db.remember(path, data)
}

async fn save_as(name: String, data: &[u8], db: &Revisions) -> Result<Option<String>, String> {
  if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
    return Err("Expected a file name without a path".into());
  }
  let extension = Path::new(&name)
    .extension().and_then(|ext| ext.to_str()).ok_or("Missing file extension")?;
  let Some(file) = AsyncFileDialog::new().set_file_name(&name).save_file().await else {
    return Ok(None);
  };
  let chosen = file.file_name();
  let same_format = Path::new(&chosen).extension().and_then(|ext| ext.to_str())
    .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
    || (extension == "vasp" && chosen.eq_ignore_ascii_case("POSCAR"))
    || (extension == "aims" && chosen.eq_ignore_ascii_case("geometry.in"))
    || (extension == "coord" && chosen.eq_ignore_ascii_case("coord"))
    || (extension == "stru" && chosen.eq_ignore_ascii_case("STRU"));
  if !same_format {
    return Err(format!("Keep the .{extension} suffix or choose a different format in Save as."));
  }
  write_atomic(file.path(), data, db)
    .map_err(|error| format!("Cannot save {}: {error}", file.file_name()))?;
  Ok(Some(chosen))
}

#[tauri::command]
async fn save_file(name: String, text: String, db: tauri::State<'_, Revisions>) -> Result<Option<String>, String> {
  save_as(name, text.as_bytes(), &db).await
}

#[tauri::command]
async fn save_png(name: String, data_url: String, db: tauri::State<'_, Revisions>) -> Result<bool, String> {
  let encoded = data_url
    .strip_prefix("data:image/png;base64,")
    .ok_or("Expected PNG data")?;
  let bytes = STANDARD
    .decode(encoded)
    .map_err(|error| format!("Invalid base64: {error}"))?;
  if !name.to_lowercase().ends_with(".png")
    || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
    || !bytes.ends_with(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")
  {
    return Err("Invalid PNG file".into());
  }
  save_as(name, &bytes, &db).await.map(|saved| saved.is_some())
}

#[tauri::command]
async fn confirm_discard(count: Option<u32>, chinese: Option<bool>) -> bool {
  let message = match (count, chinese) {
    (Some(n), Some(true)) if n > 1 => format!("放弃全部 {n} 个文档的未保存更改？"),
    (_, Some(true)) => "放弃未保存的更改？".into(),
    (Some(n), _) if n > 1 => format!("Discard unsaved changes in all {n} documents?"),
    _ => "Discard unsaved changes?".into(),
  };
  let result = AsyncMessageDialog::new()
    .set_title("ACoord Desktop")
    .set_description(message)
    .set_buttons(MessageButtons::OkCancel)
    .show()
    .await;
  result == MessageDialogResult::Ok
}

fn main() {
  let mut context = tauri::generate_context!();
  if cfg!(target_os = "windows") {
    for window in &mut context.config_mut().app.windows {
      if window.label == "main" {
        window.decorations = false;
      }
    }
  }
  let commands: Box<tauri::ipc::InvokeHandler<tauri::Wry>> = Box::new(tauri::generate_handler![
      detach_view, close_view, view_displays, move_view,
      open_file, startup_files,
      open_folder,
      close_folder,
      recent_files,
      clear_recent,
      read_selection,
      save_file,
      save_png,
      confirm_discard
  ]);
  tauri::Builder::default()
    .manage(Revisions::default())
    .manage(Projects::default())
    .manage(Incoming(std::sync::Mutex::new(std::env::args_os().skip(1).map(std::path::PathBuf::from).collect())))
    .on_window_event(|window, event| {
      if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
        native_windows::close_views(window.app_handle());
      }
    })
    .invoke_handler(move |invoke| {
      // Application commands are not restricted by plugin capability scopes.
      let allowed = native_windows::can_invoke(invoke.message.webview().label(), invoke.message.command());
      if allowed {
        commands(invoke)
      } else {
        invoke.resolver.reject("Command unavailable in this window");
        true
      }
    })
    .build(context)
    .expect("Failed to run ACoord Desktop")
    .run(|_app, _event| {
      #[cfg(target_os = "macos")]
      if let tauri::RunEvent::Opened { urls } = _event {
        use tauri::Emitter;
        let paths = urls.into_iter().filter_map(|url| url.to_file_path().ok());
        let state = _app.state::<Incoming>();
        if let Ok(mut pending) = state.0.lock() {
          pending.extend(paths);
          drop(pending);
          let _ = _app.emit_to("main", "open-files", ());
        };
      }
    });
}

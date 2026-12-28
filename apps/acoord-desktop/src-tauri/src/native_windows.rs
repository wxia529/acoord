use tauri::{
  AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// Limit secondary windows to their own position, display list and closing commands.
pub fn can_invoke(label: &str, command: &str) -> bool {
  let view_only = matches!(command, "move_view" | "view_displays" | "close_view");
  (label == "main" && !view_only) || (label.starts_with("view-") && view_only)
}

// The renderer supplies only a random token. No arbitrary URL or path is accepted.
#[tauri::command]
pub async fn detach_view(app: AppHandle, token: String) -> Result<(), String> {
  if token.len() != 36 || !token.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
    return Err("Invalid view identifier".into());
  }
  let label = format!("view-{token}");
  let url = WebviewUrl::App(format!("index.html#view-{token}").into());
  WebviewWindowBuilder::new(&app, label, url)
    .title("ACoord")
    .inner_size(820., 640.)
    .min_inner_size(440., 300.)
    .disable_drag_drop_handler()
    .build()
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn view_displays(window: WebviewWindow) -> Result<Vec<String>, String> {
  let monitors = window
    .available_monitors()
    .map_err(|error| error.to_string())?;
  Ok(
    monitors
      .iter()
      .enumerate()
      .map(|(index, monitor)| {
        format!(
          "{} · {} × {}",
          index + 1,
          monitor.size().width,
          monitor.size().height
        )
      })
      .collect(),
  )
}

#[tauri::command]
pub fn move_view(window: WebviewWindow, index: usize) -> Result<(), String> {
  let monitors = window
    .available_monitors()
    .map_err(|error| error.to_string())?;
  let area = monitors
    .get(index)
    .ok_or("Display unavailable")?
    .work_area();
  let size = window.outer_size().map_err(|error| error.to_string())?;
  let x = area.position.x + (area.size.width.saturating_sub(size.width) / 2) as i32;
  let y = area.position.y + (area.size.height.saturating_sub(size.height) / 2) as i32;
  window
    .set_position(PhysicalPosition::new(x, y))
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close_view(window: WebviewWindow) -> Result<(), String> {
  window.destroy().map_err(|error| error.to_string())
}

/// Close detached windows after the main document owner has been destroyed.
pub fn close_views(app: &AppHandle) {
  for (label, window) in app.webview_windows() {
    if label.starts_with("view-") {
      let _ = window.destroy();
    }
  }
}

#[cfg(test)]
mod tests {
  use super::can_invoke;

  #[test]
  fn secondary_windows_have_no_project_or_dialog_commands() {
    for name in [
      "open_file",
      "read_selection",
      "save_file",
      "open_folder",
      "detach_view",
      "save_png",
    ] {
      assert!(can_invoke("main", name));
      assert!(!can_invoke("view-123", name));
    }
    for name in ["close_view", "move_view", "view_displays"] {
      assert!(!can_invoke("main", name));
      assert!(can_invoke("view-123", name));
      assert!(!can_invoke("unrelated", name));
    }
  }
}

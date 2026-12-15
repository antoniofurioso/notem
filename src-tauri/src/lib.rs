mod notion;
mod search;
mod vault;

use std::path::{Path, PathBuf};
use notify_debouncer_mini::{new_debouncer, notify::RecursiveMode, DebounceEventResult, Debouncer};
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, State};
use vault::{ensure_inside, Node, Result};

#[derive(Default)]
struct AppState {
    root: Mutex<Option<PathBuf>>,
    watcher: Mutex<Option<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>>>,
}

impl AppState {
    fn root(&self) -> Result<PathBuf> {
        self.root.lock().unwrap().clone().ok_or_else(|| "no folder open".into())
    }
    fn check(&self, p: &str) -> Result<PathBuf> {
        ensure_inside(&self.root()?, Path::new(p))
    }
}

fn s(p: PathBuf) -> String {
    p.to_string_lossy().into_owned()
}

#[tauri::command]
fn open_folder(app: tauri::AppHandle, state: State<AppState>, path: String) -> Result<String> {
    let root = Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    if !root.is_dir() {
        return Err("not a folder".into());
    }
    // Let the webview show images from this folder (asset scope starts empty).
    app.asset_protocol_scope().allow_directory(&root, true).map_err(|e| e.to_string())?;
    *state.root.lock().unwrap() = Some(root.clone());
    *state.watcher.lock().unwrap() = start_watcher(app, &root).ok();
    Ok(s(root))
}

#[tauri::command]
async fn list_tree(state: State<'_, AppState>) -> Result<Node> {
    let root = state.root()?;
    tauri::async_runtime::spawn_blocking(move || vault::list_tree(&root))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_rows(state: State<'_, AppState>, dir: String) -> Result<Vec<vault::Row>> {
    let dir = state.check(&dir)?;
    tauri::async_runtime::spawn_blocking(move || vault::list_rows(&dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn read_note(state: State<AppState>, path: String) -> Result<String> {
    vault::read_note(&state.check(&path)?)
}

#[tauri::command]
fn write_note(state: State<AppState>, path: String, content: String) -> Result<()> {
    vault::write_atomic(&state.check(&path)?, &content)
}

#[tauri::command]
fn create_note(state: State<AppState>, dir: String, name: String) -> Result<String> {
    vault::create_note(&state.check(&dir)?, &name).map(s)
}

#[tauri::command]
fn create_folder(state: State<AppState>, dir: String, name: String) -> Result<String> {
    vault::create_folder(&state.check(&dir)?, &name).map(s)
}

#[tauri::command]
fn rename(state: State<AppState>, path: String, new_name: String) -> Result<String> {
    let p = state.check(&path)?;
    if p == state.root()? {
        return Err("can't rename the open folder".into());
    }
    vault::rename(&p, &new_name).map(s)
}

#[tauri::command]
fn move_path(state: State<AppState>, path: String, dest_dir: String) -> Result<String> {
    let p = state.check(&path)?;
    if p == state.root()? {
        return Err("can't move the open folder".into());
    }
    vault::move_into(&p, &state.check(&dest_dir)?).map(s)
}

#[tauri::command]
fn trash(state: State<AppState>, path: String) -> Result<()> {
    let p = state.check(&path)?;
    if p == state.root()? {
        return Err("can't trash the open folder".into());
    }
    vault::trash(&p)
}

const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "heic", "tiff"];

/// Watch the folder; emit `vault-changed` with the changed paths (debounced).
fn start_watcher(app: tauri::AppHandle, root: &Path) -> std::result::Result<Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>, String> {
    let root_owned = root.to_path_buf();
    let mut deb = new_debouncer(Duration::from_millis(250), move |res: DebounceEventResult| {
        let Ok(batch) = res else { return };
        let events = match batch {
            notify_debouncer_mini::DebouncedEventBatch::Events(ev) => ev,
            // events were missed: tell the UI everything may have changed
            _ => {
                let _ = app.emit("vault-changed", vec![s(root_owned.clone())]);
                return;
            }
        };
        let mut paths: Vec<String> = events
            .into_iter()
            .map(|e| e.path)
            .filter(|p| {
                let rel = p.strip_prefix(&root_owned).unwrap_or(p);
                // ignore hidden files/dirs (incl. our own `.x.md.notem-tmp`) and skipped dirs
                !rel.components().any(|c| {
                    let s = c.as_os_str().to_string_lossy();
                    s.starts_with('.') || vault::SKIP_DIRS.contains(&s.as_ref())
                })
            })
            .map(s)
            .collect();
        paths.sort();
        paths.dedup();
        if !paths.is_empty() {
            let _ = app.emit("vault-changed", paths);
        }
    })
    .map_err(|e| e.to_string())?;
    deb.watcher().watch(root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    Ok(deb)
}

#[tauri::command]
async fn search(state: State<'_, AppState>, query: String) -> Result<Vec<search::Hit>> {
    let root = state.root()?;
    tauri::async_runtime::spawn_blocking(move || search::search(&root, &query))
        .await
        .map_err(|e| e.to_string())
}

#[derive(Clone, serde::Serialize)]
struct Progress {
    done: usize,
    total: usize,
}

/// Import a Notion export zip into `dest_dir` (inside the open folder).
#[tauri::command]
async fn import_notion(app: tauri::AppHandle, state: State<'_, AppState>, zip_path: String, dest_dir: String) -> Result<notion::ImportSummary> {
    let dest = state.check(&dest_dir)?;
    let zip = PathBuf::from(zip_path);
    tauri::async_runtime::spawn_blocking(move || {
        let mut last = std::time::Instant::now();
        notion::import_notion(&zip, &dest, |done, total| {
            if done == total || last.elapsed() > Duration::from_millis(50) {
                last = std::time::Instant::now();
                let _ = app.emit("import-progress", Progress { done, total });
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn build_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let item = |id: &str, label: &str, accel: Option<&str>| MenuItem::with_id(app, id, label, true, accel);
    let app_menu = Submenu::with_items(
        app,
        "Notem",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Notem"), Some(AboutMetadata::default()))?,
            &item("check-updates", "Check for Updates…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item("settings", "Settings…", Some("CmdOrCtrl+Comma"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("new-note", "New Note", Some("CmdOrCtrl+N"))?,
            &item("new-tab", "New Tab", Some("CmdOrCtrl+T"))?,
            &item("open-folder", "Add Workspace…", Some("CmdOrCtrl+O"))?,
            &item("switch-workspace", "Switch Workspace…", Some("CmdOrCtrl+Alt+O"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("quick-open", "Quick Open…", Some("CmdOrCtrl+P"))?,
            &item("search", "Search in Folder…", Some("CmdOrCtrl+Shift+F"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("import-notion", "Import Notion export…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item("close-tab", "Close Tab", Some("CmdOrCtrl+W"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("toggle-sidebar", "Toggle Sidebar", Some("CmdOrCtrl+Backslash"))?,
            &item("toggle-outline", "Outline", Some("CmdOrCtrl+Shift+O"))?,
            &item("toggle-full-width", "Full Width", Some("CmdOrCtrl+Shift+L"))?,
            &item("source-mode", "Markdown Source", Some("CmdOrCtrl+Shift+M"))?,
            &PredefinedMenuItem::separator(app)?,
            &item("split-right", "Split Right", Some("CmdOrCtrl+Alt+Backslash"))?,
            &item("next-tab", "Next Tab", Some("CmdOrCtrl+Shift+BracketRight"))?,
            &item("prev-tab", "Previous Tab", Some("CmdOrCtrl+Shift+BracketLeft"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

/// Open a file from the folder with its default app (e.g. Preview for PDFs).
#[tauri::command]
fn open_with_default_app(app: tauri::AppHandle, state: State<AppState>, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = state.check(&path)?;
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Show a file or folder in Finder.
#[tauri::command]
fn reveal_in_finder(app: tauri::AppHandle, state: State<AppState>, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let p = state.check(&path)?;
    app.opener().reveal_item_in_dir(p).map_err(|e| e.to_string())
}

/// Copy a file the user picked (anywhere on disk) into the note's attachments folder.
#[tauri::command]
async fn import_attachment(state: State<'_, AppState>, note_path: String, src: String) -> Result<String> {
    let note = state.check(&note_path)?;
    let src = PathBuf::from(src);
    let name = src.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = src.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !IMAGE_EXTS.contains(&ext.as_str()) {
        return Err("only images can be attached".into());
    }
    let bytes = std::fs::read(&src).map_err(|e| e.to_string())?;
    vault::save_attachment(&note, &name, &bytes)
}

/// Save pasted / dropped image bytes into the note's attachments folder.
#[tauri::command]
async fn save_attachment(state: State<'_, AppState>, note_path: String, name: String, bytes: Vec<u8>) -> Result<String> {
    let note = state.check(&note_path)?;
    vault::save_attachment(&note, &name, &bytes)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .manage(AppState::default())
        .menu(build_menu)
        .on_menu_event(|app, event| {
            let _ = app.emit("menu", event.id().0.clone());
        })
        .invoke_handler(tauri::generate_handler![
            open_folder,
            list_tree,
            read_note,
            list_rows,
            write_note,
            create_note,
            create_folder,
            rename,
            move_path,
            trash,
            import_attachment,
            save_attachment,
            search,
            import_notion,
            open_with_default_app,
            reveal_in_finder
        ])
        .run(tauri::generate_context!())
        .expect("error while running Notem");
}

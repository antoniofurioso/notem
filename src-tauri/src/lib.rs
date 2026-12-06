mod vault;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, State};
use vault::{ensure_inside, Node, Result};

#[derive(Default)]
struct AppState {
    root: Mutex<Option<PathBuf>>,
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
        .plugin(tauri_plugin_store::Builder::default().build())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            open_folder,
            list_tree,
            read_note,
            write_note,
            create_note,
            create_folder,
            rename,
            move_path,
            trash,
            import_attachment,
            save_attachment
        ])
        .run(tauri::generate_context!())
        .expect("error while running Notem");
}

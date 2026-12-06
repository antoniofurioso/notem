mod vault;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;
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
fn open_folder(state: State<AppState>, path: String) -> Result<String> {
    let root = Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    if !root.is_dir() {
        return Err("not a folder".into());
    }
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
            trash
        ])
        .run(tauri::generate_context!())
        .expect("error while running Notem");
}

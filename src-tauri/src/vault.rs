//! Filesystem operations on the open folder ("vault").
//! Every path coming from the frontend is checked to live inside the root.

use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub const SKIP_DIRS: &[&str] = &[".obsidian", "node_modules", ".git", ".trash"];

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Node>>,
}

pub type Result<T> = std::result::Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Reject paths that escape `root` (relative, `..`, or outside prefix).
pub fn ensure_inside(root: &Path, p: &Path) -> Result<PathBuf> {
    if !p.is_absolute() {
        return Err("path must be absolute".into());
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("path may not contain '..'".into());
    }
    if !p.starts_with(root) {
        return Err("path is outside the open folder".into());
    }
    Ok(p.to_path_buf())
}

fn is_md(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

/// Files Notem can show besides notes: images and PDFs.
pub const VIEWABLE_EXTS: &[&str] = &["pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "heic", "heif", "tif", "tiff", "ico"];

fn is_viewable(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| VIEWABLE_EXTS.iter().any(|v| e.eq_ignore_ascii_case(v)))
        .unwrap_or(false)
}

fn sort_nodes(v: &mut [Node]) {
    v.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

/// Walk `root` and build a tree of folders, `.md` notes, images and PDFs.
/// Hidden entries, `.obsidian`, `node_modules`, `.git` and gitignored paths are skipped.
pub fn list_tree(root: &Path) -> Result<Node> {
    let walker = ignore::WalkBuilder::new(root)
        .standard_filters(true)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !(e.depth() > 0 && (name.starts_with('.') || SKIP_DIRS.contains(&name.as_ref())))
        })
        .build();

    // parent dir -> children
    let mut kids: BTreeMap<PathBuf, Vec<Node>> = BTreeMap::new();
    let mut dirs: Vec<PathBuf> = Vec::new();
    for entry in walker.flatten() {
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path().to_path_buf();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if !is_dir && !is_md(&path) && !is_viewable(&path) {
            continue;
        }
        let parent = path.parent().unwrap_or(root).to_path_buf();
        if is_dir {
            dirs.push(path.clone());
        }
        kids.entry(parent).or_default().push(Node {
            name: entry.file_name().to_string_lossy().into_owned(),
            path: path.to_string_lossy().into_owned(),
            is_dir,
            children: None,
        });
    }

    fn build(dir: &Path, kids: &mut BTreeMap<PathBuf, Vec<Node>>) -> Vec<Node> {
        let mut nodes = kids.remove(dir).unwrap_or_default();
        for n in nodes.iter_mut() {
            if n.is_dir {
                n.children = Some(build(Path::new(&n.path), kids));
            }
        }
        sort_nodes(&mut nodes);
        nodes
    }

    Ok(Node {
        name: root
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| root.to_string_lossy().into_owned()),
        path: root.to_string_lossy().into_owned(),
        is_dir: true,
        children: Some(build(root, &mut kids)),
    })
}

pub fn read_note(p: &Path) -> Result<String> {
    fs::read_to_string(p).map_err(err)
}

/// Atomic write: temp file in the same dir, fsync, then rename over the target.
pub fn write_atomic(p: &Path, content: &str) -> Result<()> {
    let dir = p.parent().ok_or("no parent dir")?;
    let name = p.file_name().ok_or("no file name")?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.notem-tmp"));
    let res = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        if let Ok(meta) = fs::metadata(p) {
            let _ = fs::set_permissions(&tmp, meta.permissions());
        }
        fs::rename(&tmp, p)
    })();
    if res.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    res.map_err(err)
}

fn validate_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\0') {
        return Err("invalid name".into());
    }
    Ok(name)
}

/// First non-existing `dir/stem{ suffix}.ext`, e.g. `Untitled.md`, `Untitled 2.md`.
pub fn unique_path(dir: &Path, stem: &str, ext: Option<&str>) -> PathBuf {
    let make = |i: u32| {
        let base = if i == 1 { stem.to_string() } else { format!("{stem} {i}") };
        match ext {
            Some(e) => dir.join(format!("{base}.{e}")),
            None => dir.join(base),
        }
    };
    (1..).map(make).find(|p| !p.exists()).unwrap()
}

pub fn create_note(dir: &Path, name: &str) -> Result<PathBuf> {
    let name = validate_name(name)?;
    let stem = name.strip_suffix(".md").unwrap_or(name);
    let p = unique_path(dir, stem, Some("md"));
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&p)
        .map_err(err)?;
    Ok(p)
}

pub fn create_folder(dir: &Path, name: &str) -> Result<PathBuf> {
    let name = validate_name(name)?;
    let p = unique_path(dir, name, None);
    fs::create_dir(&p).map_err(err)?;
    Ok(p)
}

/// Rename in place; never overwrites. Keeps the file's extension if the user drops it.
pub fn rename(p: &Path, new_name: &str) -> Result<PathBuf> {
    let mut new_name = validate_name(new_name)?.to_string();
    if p.is_file() {
        if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            if !new_name.to_lowercase().ends_with(&format!(".{}", ext.to_lowercase())) {
                new_name.push('.');
                new_name.push_str(ext);
            }
        }
    }
    let dest = p.parent().ok_or("no parent")?.join(&new_name);
    if dest == p {
        return Ok(dest);
    }
    // Case-only renames on case-insensitive FS: dest "exists" but is the same file.
    let case_only = dest.to_string_lossy().to_lowercase() == p.to_string_lossy().to_lowercase();
    if dest.exists() && !case_only {
        return Err(format!("\"{new_name}\" already exists"));
    }
    fs::rename(p, &dest).map_err(err)?;
    Ok(dest)
}

/// Move `p` into `dest_dir`; never overwrites, never into itself.
pub fn move_into(p: &Path, dest_dir: &Path) -> Result<PathBuf> {
    if !dest_dir.is_dir() {
        return Err("destination is not a folder".into());
    }
    if dest_dir.starts_with(p) {
        return Err("can't move a folder into itself".into());
    }
    let name = p.file_name().ok_or("no file name")?;
    let dest = dest_dir.join(name);
    if dest == p {
        return Ok(dest);
    }
    if dest.exists() {
        return Err(format!("\"{}\" already exists there", name.to_string_lossy()));
    }
    fs::rename(p, &dest).map_err(err)?;
    Ok(dest)
}

fn slug(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if c.is_alphanumeric() || matches!(c, '_' | '-') { c } else { '-' })
        .collect();
    while out.contains("--") {
        out = out.replace("--", "-");
    }
    out.trim_matches('-').to_string()
}

/// Safe `(stem, ext)` for an attachment: letters, digits, `-`, `_`; anything else becomes `-`.
pub fn sanitize_file_name(name: &str) -> (String, Option<String>) {
    let base = Path::new(name).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let (stem, ext) = match base.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e)),
        _ => (base.as_str(), None),
    };
    let stem = slug(stem);
    let ext = ext.map(|e| slug(e).to_lowercase()).filter(|e| !e.is_empty());
    (if stem.is_empty() { "image".into() } else { stem }, ext)
}

/// Write `bytes` into `<note dir>/attachments/` under a unique name.
/// Returns the Markdown link target relative to the note, e.g. `attachments/pic.png`.
pub fn save_attachment(note: &Path, name: &str, bytes: &[u8]) -> Result<String> {
    let dir = note.parent().ok_or("no parent")?.join("attachments");
    fs::create_dir_all(&dir).map_err(err)?;
    let (stem, ext) = sanitize_file_name(name);
    let file_name = |i: u32| {
        let s = if i == 1 { stem.clone() } else { format!("{stem}-{i}") };
        match &ext {
            Some(e) => format!("{s}.{e}"),
            None => s,
        }
    };
    for i in 1..10_000 {
        let dest = dir.join(file_name(i));
        match fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
            Ok(mut f) => {
                f.write_all(bytes).map_err(err)?;
                f.sync_all().map_err(err)?;
                return Ok(format!("attachments/{}", file_name(i)));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("too many attachments with this name".into())
}

/// One note in a database folder: its frontmatter (raw YAML text) and first image.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub path: String,
    pub frontmatter: String,
    /// absolute path or http(s) URL of the first image in the note, for gallery cards
    pub image: Option<String>,
    pub modified: u64,
}

fn frontmatter_of(text: &str) -> &str {
    let t = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = t.strip_prefix("---") else { return "" };
    let Some(rest) = rest.strip_prefix('\n').or_else(|| rest.strip_prefix("\r\n")) else { return "" };
    let mut off = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return &rest[..off];
        }
        off += line.len();
    }
    ""
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// First `![..](target)` or `![[target]]` in the note, resolved to a file (or kept as a URL).
fn first_image(text: &str, note_dir: &Path) -> Option<String> {
    let md = text.find("![").map(|i| (i, &text[i..]));
    let (_, tail) = md?;
    let target = if let Some(rest) = tail.strip_prefix("![[") {
        rest.split(|c| c == ']' || c == '|').next()?.to_string()
    } else {
        let close = tail.find("](")?;
        let rest = &tail[close + 2..];
        let end = rest.find(|c| c == ')' || c == ' ' || c == '\n')?;
        rest[..end].trim_matches(|c| c == '<' || c == '>').to_string()
    };
    if target.starts_with("http://") || target.starts_with("https://") {
        return Some(target);
    }
    let decoded = percent_decode(&target);
    let candidates = [note_dir.join(&decoded), note_dir.join("attachments").join(&decoded)];
    candidates.into_iter().find(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned())
}

/// The notes directly inside `dir` (a database's rows).
pub fn list_rows(dir: &Path) -> Result<Vec<Row>> {
    let mut rows = Vec::new();
    for entry in fs::read_dir(dir).map_err(err)?.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || !p.is_file() || !is_md(&p) {
            continue;
        }
        let Ok(text) = fs::read_to_string(&p) else { continue };
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        rows.push(Row {
            frontmatter: frontmatter_of(&text).to_string(),
            image: first_image(&text, dir),
            path: p.to_string_lossy().into_owned(),
            modified,
        });
    }
    rows.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    Ok(rows)
}

/// Move to the system Trash (never a hard delete).
pub fn trash(p: &Path) -> Result<()> {
    #[allow(unused_mut)]
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete(p).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        fs::create_dir_all(root.join("b/sub")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        fs::write(root.join("B note.md"), "b").unwrap();
        fs::write(root.join("b/sub/deep.md"), "d").unwrap();
        fs::write(root.join("b/image.png"), "x").unwrap();
        fs::write(root.join(".hidden.md"), "h").unwrap();
        fs::write(root.join(".obsidian/app.md"), "o").unwrap();
        fs::write(root.join("node_modules/x/r.md"), "r").unwrap();
        (t, root)
    }

    #[test]
    fn tree_filters_and_sorts() {
        let (_t, root) = setup();
        let tree = list_tree(&root).unwrap();
        let names: Vec<_> = tree.children.as_ref().unwrap().iter().map(|n| n.name.clone()).collect();
        assert_eq!(names, vec!["b", "a.md", "B note.md"]);
        let b = &tree.children.as_ref().unwrap()[0];
        let bnames: Vec<_> = b.children.as_ref().unwrap().iter().map(|n| n.name.clone()).collect();
        assert_eq!(bnames, vec!["sub", "image.png"]); // images/PDFs listed, dirs first
        assert_eq!(b.children.as_ref().unwrap()[0].children.as_ref().unwrap()[0].name, "deep.md");
    }

    #[test]
    fn atomic_write_roundtrip_bytes() {
        let (_t, root) = setup();
        let p = root.join("a.md");
        let s = "---\ntitle: x\n---\n\n# Hi\r\n\ttab  \n";
        write_atomic(&p, s).unwrap();
        assert_eq!(fs::read(&p).unwrap(), s.as_bytes());
        assert!(!root.join(".a.md.notem-tmp").exists());
    }

    #[test]
    fn create_rename_move_no_overwrite() {
        let (_t, root) = setup();
        let n1 = create_note(&root, "Untitled").unwrap();
        let n2 = create_note(&root, "Untitled").unwrap();
        assert_eq!(n1.file_name().unwrap(), "Untitled.md");
        assert_eq!(n2.file_name().unwrap(), "Untitled 2.md");
        assert!(rename(&n2, "Untitled").is_err());
        let r = rename(&n2, "Renamed").unwrap();
        assert_eq!(r.file_name().unwrap(), "Renamed.md");
        let m = move_into(&r, &root.join("b")).unwrap();
        assert!(m.exists() && !r.exists());
        assert!(move_into(&root.join("b"), &root.join("b/sub")).is_err());
        assert!(rename(&root.join("a.md"), "../x").is_err());
        // other files keep their extension too
        let png = rename(&root.join("b/image.png"), "photo").unwrap();
        assert_eq!(png.file_name().unwrap(), "photo.png");
    }

    #[test]
    fn attachments_unique_and_sanitized() {
        let (_t, root) = setup();
        let note = root.join("b/sub/deep.md");
        assert_eq!(save_attachment(&note, "My Pic (1).PNG", b"x").unwrap(), "attachments/My-Pic-1.png");
        assert_eq!(save_attachment(&note, "My Pic (1).PNG", b"y").unwrap(), "attachments/My-Pic-1-2.png");
        assert_eq!(save_attachment(&note, "../../evil.png", b"z").unwrap(), "attachments/evil.png");
        assert!(root.join("b/sub/attachments/evil.png").exists());
    }

    #[test]
    fn database_rows() {
        let (_t, root) = setup();
        let db = root.join("db");
        fs::create_dir_all(db.join("attachments")).unwrap();
        fs::create_dir_all(db.join("sub")).unwrap();
        fs::write(db.join("attachments/pic one.png"), "x").unwrap();
        fs::write(db.join("A.md"), "---\nStatus: Done\ntags:\n  - x\n---\n# A\n\n![](attachments/pic%20one.png)\n").unwrap();
        fs::write(db.join("B.md"), "# B no frontmatter ![x](https://e.com/i.png)").unwrap();
        fs::write(db.join("sub/C.md"), "---\na: 1\n---\n").unwrap();
        fs::write(db.join("note.txt"), "x").unwrap();
        let rows = list_rows(&db).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].frontmatter, "Status: Done\ntags:\n  - x\n");
        assert!(rows[0].image.as_deref().unwrap().ends_with("attachments/pic one.png"));
        assert_eq!(rows[1].frontmatter, "");
        assert_eq!(rows[1].image.as_deref(), Some("https://e.com/i.png"));
    }

    #[test]
    fn inside_root_guard() {
        let root = Path::new("/vault");
        assert!(ensure_inside(root, Path::new("/vault/a.md")).is_ok());
        assert!(ensure_inside(root, Path::new("/vault/../etc/passwd")).is_err());
        assert!(ensure_inside(root, Path::new("/etc/passwd")).is_err());
        assert!(ensure_inside(root, Path::new("a.md")).is_err());
    }
}

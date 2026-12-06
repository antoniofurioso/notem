//! Full-text search over the vault's `.md` files.

use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use crate::vault::SKIP_DIRS;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub path: String,
    /// 1-based line number.
    pub line: usize,
    /// The matching line, trimmed to a window around the first match.
    pub snippet: String,
}

const MAX_TOTAL: usize = 500;
const MAX_PER_FILE: usize = 20;
const SNIPPET: usize = 140;

fn snippet(line: &str, byte_at: usize, qlen: usize) -> String {
    let chars: Vec<(usize, char)> = line.char_indices().collect();
    let ci = chars.iter().position(|(b, _)| *b >= byte_at).unwrap_or(0);
    let start = ci.saturating_sub(SNIPPET / 3);
    let end = (start + SNIPPET.max(qlen + 20)).min(chars.len());
    let mut s: String = chars[start..end].iter().map(|(_, c)| *c).collect();
    s = s.trim().to_string();
    if start > 0 {
        s.insert(0, '…');
    }
    if end < chars.len() {
        s.push('…');
    }
    s
}

/// Case-insensitive substring search across every `.md` file under `root`.
/// Walks in parallel; results are sorted by path then line.
pub fn search(root: &Path, query: &str) -> Vec<Hit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return vec![];
    }
    let hits = Mutex::new(Vec::new());
    let total = AtomicUsize::new(0);

    ignore::WalkBuilder::new(root)
        .standard_filters(true)
        .require_git(false)
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !(e.depth() > 0 && (name.starts_with('.') || SKIP_DIRS.contains(&name.as_ref())))
        })
        .build_parallel()
        .run(|| {
            Box::new(|entry| {
                use ignore::WalkState;
                if total.load(Ordering::Relaxed) >= MAX_TOTAL {
                    return WalkState::Quit;
                }
                let Ok(entry) = entry else { return WalkState::Continue };
                let p = entry.path();
                let is_md = p.extension().map(|e| e.eq_ignore_ascii_case("md")).unwrap_or(false);
                if !is_md || !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                    return WalkState::Continue;
                }
                let Ok(text) = std::fs::read_to_string(p) else { return WalkState::Continue };
                let lower = text.to_lowercase();
                if !lower.contains(&q) {
                    return WalkState::Continue;
                }
                let mut local = Vec::new();
                for (i, line) in text.lines().enumerate() {
                    let ll = line.to_lowercase();
                    if let Some(at) = ll.find(&q) {
                        // lowercasing can change byte lengths in a few scripts; then just start the window at 0
                        let at = if ll.len() == line.len() && line.is_char_boundary(at) { at } else { 0 };
                        local.push(Hit {
                            path: p.to_string_lossy().into_owned(),
                            line: i + 1,
                            snippet: snippet(line, at, q.chars().count()),
                        });
                        if local.len() >= MAX_PER_FILE {
                            break;
                        }
                    }
                }
                total.fetch_add(local.len(), Ordering::Relaxed);
                hits.lock().unwrap().extend(local);
                WalkState::Continue
            })
        });

    let mut v = hits.into_inner().unwrap();
    v.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()).then(a.line.cmp(&b.line)));
    v.truncate(MAX_TOTAL);
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::Instant;

    #[test]
    fn finds_case_insensitive_with_lines() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join("a.md"), "hello\nThe Quick fox\n").unwrap();
        fs::write(root.join("sub/b.md"), "quick quick").unwrap();
        fs::write(root.join("c.txt"), "quick").unwrap();
        fs::write(root.join(".obsidian/x.md"), "quick").unwrap();
        let hits = search(root, "QUICK");
        assert_eq!(hits.len(), 2);
        assert!(hits[0].path.ends_with("a.md") && hits[0].line == 2 && hits[0].snippet == "The Quick fox");
        assert!(hits[1].path.ends_with("sub/b.md") && hits[1].line == 1);
        assert!(search(root, "  ").is_empty());
    }

    #[test]
    fn unicode_snippet_window() {
        let long = format!("{}needle{}", "é".repeat(200), "ü".repeat(200));
        let s = snippet(&long, long.find("needle").unwrap(), 6);
        assert!(s.contains("needle") && s.starts_with('…') && s.ends_with('…'));
    }

    #[test]
    fn five_thousand_notes_under_200ms() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        let body = "Lorem ipsum dolor sit amet, consectetur adipiscing elit.\n".repeat(40);
        for d in 0..50 {
            let dir = root.join(format!("folder {d}"));
            fs::create_dir_all(&dir).unwrap();
            for n in 0..100 {
                let extra = if d == 7 && n == 3 { "the zebra crossing\n" } else { "" };
                fs::write(dir.join(format!("note {n}.md")), format!("# Note {n}\n{body}{extra}")).unwrap();
            }
        }
        search(root, "warmup"); // warm the OS file cache
        let t0 = Instant::now();
        let hits = search(root, "Zebra");
        let ms = t0.elapsed().as_millis();
        assert_eq!(hits.len(), 1);
        eprintln!("search over 5000 notes: {ms} ms");
        if !cfg!(debug_assertions) {
            assert!(ms < 200, "took {ms} ms");
        }
    }
}

//! Import a Notion "Markdown & CSV" export (.zip) into plain Markdown files.
//!
//! - strips Notion's 32-char IDs from names (`Meeting notes 1a2b…f9.md` → `Meeting notes.md`)
//! - rewrites internal links / image paths to the renamed files
//! - turns each database CSV into a `.md` GFM table and gives its row pages frontmatter
//! - turns `<aside>` blocks into Obsidian callouts, keeps other HTML as-is
//! - never touches existing files: on any clash it imports into `Notion import <date>/`

use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub pages: usize,
    pub databases: usize,
    pub attachments: usize,
    pub warnings: Vec<String>,
    /// Folder the export was written into.
    pub dest: String,
}

type Result<T> = std::result::Result<T, String>;

// ---------- names ----------

fn is_hex32(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// `Name 0123…(32 hex)` → `Name`; also handles `_all` (database CSV) and a missing space.
/// Returns the cleaned name and whether this is an `_all` CSV.
pub fn strip_id(component: &str, is_file: bool) -> (String, bool) {
    let (stem, ext) = match (is_file, component.rfind('.')) {
        (true, Some(i)) if i > 0 => (&component[..i], &component[i..]),
        _ => (component, ""),
    };
    let (stem, all) = match stem.strip_suffix("_all") {
        Some(s) if ext.eq_ignore_ascii_case(".csv") => (s, true),
        _ => (stem, false),
    };
    let cleaned = if stem.len() >= 32 && stem.is_char_boundary(stem.len() - 32) && is_hex32(&stem[stem.len() - 32..]) {
        let rest = stem[..stem.len() - 32].trim_end();
        if rest.is_empty() { stem } else { rest }
    } else {
        stem
    };
    (format!("{cleaned}{ext}"), all)
}

fn with_suffix(name: &str, n: usize, is_file: bool) -> String {
    match (is_file, name.rfind('.')) {
        (true, Some(i)) if i > 0 => format!("{} ({n}){}", &name[..i], &name[i..]),
        _ => format!("{name} ({n})"),
    }
}

// ---------- url helpers ----------

pub fn percent_decode(s: &str) -> String {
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

/// Encode what would break a Markdown link target.
pub fn encode_link(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '%' => out.push_str("%25"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            '#' => out.push_str("%23"),
            '?' => out.push_str("%3F"),
            _ => out.push(c),
        }
    }
    out
}

/// Normalize `a/b/../c` style paths (no leading `/`).
fn normalize(parts: impl IntoIterator<Item = String>) -> Option<String> {
    let mut v: Vec<String> = Vec::new();
    for p in parts {
        match p.as_str() {
            "" | "." => {}
            ".." => {
                v.pop()?;
            }
            _ => v.push(p),
        }
    }
    Some(v.join("/"))
}

fn dir_of(p: &str) -> &str {
    p.rfind('/').map(|i| &p[..i]).unwrap_or("")
}

/// Relative path from directory `from_dir` to file `to`.
fn relative(from_dir: &str, to: &str) -> String {
    let a: Vec<&str> = from_dir.split('/').filter(|s| !s.is_empty()).collect();
    let b: Vec<&str> = to.split('/').filter(|s| !s.is_empty()).collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut parts: Vec<&str> = vec![".."; a.len() - common];
    parts.extend(&b[common..]);
    parts.join("/")
}

// ---------- markdown transforms ----------

/// Old export path → new path, with fallbacks for Notion's quirks.
pub struct Lookup<'a> {
    map: &'a HashMap<String, String>,
    ids: &'a HashMap<String, String>,
}

impl Lookup<'_> {
    /// Resolve `target` (percent-decoded, relative to the old directory `old_dir`).
    fn resolve(&self, old_dir: &str, target: &str) -> Option<String> {
        let joined = normalize(old_dir.split('/').chain(target.split('/')).map(str::to_string))?;
        if let Some(n) = self.map.get(&joined) {
            return Some(n.clone());
        }
        // links to a database *view* point at `View <id>.md`, but only `<id>.csv` exists
        if let Some(stem) = joined.strip_suffix(".md") {
            for alt in [format!("{stem}.csv"), format!("{stem}_all.csv")] {
                if let Some(n) = self.map.get(&alt) {
                    return Some(n.clone());
                }
            }
        }
        // last resort: the Notion ID in the file name
        let base = joined.rsplit('/').next()?;
        let stem = base.rsplit_once('.').map(|(s, _)| s).unwrap_or(base);
        let stem = stem.strip_suffix("_all").unwrap_or(stem);
        (stem.len() >= 32 && stem.is_char_boundary(stem.len() - 32))
            .then(|| &stem[stem.len() - 32..])
            .filter(|id| is_hex32(id))
            .and_then(|id| self.ids.get(id).cloned())
    }
}

fn is_external(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url.is_empty() || url.starts_with('#') || lower.contains("://") || lower.starts_with("mailto:") || lower.starts_with("data:")
}

/// Rewrite `](target)` link targets that point at files in the export.
fn rewrite_links(md: &str, old_path: &str, new_path: &str, lookup: &Lookup, warnings: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(md.len());
    let mut rest = md;
    while let Some(i) = rest.find("](") {
        out.push_str(&rest[..i + 2]);
        rest = &rest[i + 2..];
        // find the closing paren, allowing balanced parens inside
        let mut depth = 0usize;
        let mut end = None;
        for (j, c) in rest.char_indices() {
            match c {
                '(' => depth += 1,
                ')' if depth == 0 => {
                    end = Some(j);
                    break;
                }
                ')' => depth -= 1,
                '\n' => break,
                _ => {}
            }
        }
        let Some(end) = end else { continue };
        let target = &rest[..end];
        out.push_str(&rewrite_target(target, old_path, new_path, lookup, warnings));
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

fn rewrite_target(target: &str, old_path: &str, new_path: &str, lookup: &Lookup, warnings: &mut Vec<String>) -> String {
    let t = target.trim();
    // keep `(url "title")` titles
    let (url, title) = match t.find(" \"") {
        Some(i) if t.ends_with('"') => (&t[..i], &t[i..]),
        _ => (t, ""),
    };
    let url = url.trim_start_matches('<').trim_end_matches('>');
    if is_external(url) {
        return target.to_string();
    }
    let (path_part, frag) = match url.find('#') {
        Some(i) => (&url[..i], &url[i..]),
        None => (url, ""),
    };
    let decoded = percent_decode(path_part);
    match lookup.resolve(dir_of(old_path), &decoded) {
        Some(new_target) => format!("{}{}{}", encode_link(&relative(dir_of(new_path), &new_target)), frag, title),
        None => {
            warnings.push(format!("Unresolved link in \"{new_path}\": {decoded}"));
            target.to_string()
        }
    }
}

const PLACEHOLDER: &str = "\u{1}NOTEM-TABLE-";
fn placeholder(i: usize) -> String {
    format!("{PLACEHOLDER}{i}\u{1}")
}

/// Notion's inline database = a line that is only a link to a CSV. Keep the link
/// (bolded) and leave a placeholder below it for the table. Returns the CSVs in order.
fn mark_inline_databases(md: &str, old_path: &str, csv_alias: &HashMap<String, String>) -> (String, Vec<String>) {
    let mut out = Vec::new();
    let mut found = Vec::new();
    let mut fence = false;
    for line in md.split('\n') {
        let t = line.trim();
        if t.starts_with("```") {
            fence = !fence;
        }
        let parsed = (!fence && t.starts_with('[') && t.ends_with(')'))
            .then(|| t.find("](").map(|i| (&t[1..i], &t[i + 2..t.len() - 1])))
            .flatten();
        let csv = parsed.and_then(|(_, target)| {
            let joined = normalize(dir_of(old_path).split('/').chain(percent_decode(target).split('/')).map(str::to_string))?;
            csv_alias.get(&joined).cloned()
        });
        match (parsed, csv) {
            (Some((text, target)), Some(csv)) => {
                out.push(format!("**[{text}]({target})**"));
                out.push(String::new());
                out.push(placeholder(found.len()));
                found.push(csv);
            }
            _ => out.push(line.to_string()),
        }
    }
    (out.join("\n"), found)
}

/// `<aside> … </aside>` (Notion callout) → `> [!note]` callout. Other HTML is kept.
fn convert_html(md: &str) -> String {
    let mut out = Vec::new();
    let mut in_aside = false;
    let mut aside: Vec<String> = Vec::new();
    for line in md.split('\n') {
        let t = line.trim();
        if !in_aside && t.eq_ignore_ascii_case("<aside>") {
            in_aside = true;
            aside.clear();
            continue;
        }
        if in_aside && t.eq_ignore_ascii_case("</aside>") {
            in_aside = false;
            while aside.last().map(|l| l.trim().is_empty()).unwrap_or(false) {
                aside.pop();
            }
            out.push("> [!note]".to_string());
            for l in &aside {
                out.push(if l.trim().is_empty() { ">".into() } else { format!("> {l}") });
            }
            continue;
        }
        if in_aside {
            aside.push(line.to_string());
        } else {
            out.push(line.replace("<br>", "<br/>"));
        }
    }
    if in_aside {
        // unterminated: keep original text
        out.push("<aside>".into());
        out.extend(aside);
    }
    out.join("\n")
}

// ---------- CSV ----------

pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let text = text.trim_start_matches('\u{feff}');
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(c);
            }
            continue;
        }
        match c {
            '"' if field.is_empty() => quoted = true,
            ',' => row.push(std::mem::take(&mut field)),
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            _ => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.retain(|r| !(r.len() == 1 && r[0].is_empty()));
    rows
}

fn cell(s: &str) -> String {
    s.replace('|', "\\|").replace("\r\n", "<br/>").replace('\n', "<br/>")
}

fn yaml_str(s: &str) -> String {
    let plain = !s.is_empty()
        && !s.starts_with(|c: char| " -?:,[]{}#&*!|>'\"%@`".contains(c))
        && !s.contains(": ")
        && !s.contains(" #")
        && !s.ends_with(' ')
        && !s.contains('\n')
        && !matches!(s.to_ascii_lowercase().as_str(), "true" | "false" | "yes" | "no" | "null" | "~")
        && s.parse::<f64>().is_err();
    if plain {
        s.to_string()
    } else {
        format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n"))
    }
}

fn frontmatter(header: &[String], row: &[String], checks: &[bool]) -> String {
    let mut s = String::from("---\n");
    for (c, (k, v)) in header.iter().zip(row).enumerate() {
        let k = k.trim();
        if k.is_empty() {
            continue;
        }
        let value = if checks.get(c).copied().unwrap_or(false) {
            (v.trim() == "Yes").to_string()
        } else if v.is_empty() {
            "\"\"".into()
        } else if let Some(rels) = parse_relations(v) {
            yaml_str(&rels.iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>().join(", "))
        } else {
            yaml_str(v)
        };
        s.push_str(&format!("{}: {value}\n", yaml_str(k)));
    }
    s.push_str("---\n");
    s
}

/// A database: header, rows and (if found) each row's page, as new paths.
pub struct Table {
    title: String,
    header: Vec<String>,
    rows: Vec<(Vec<String>, Option<String>)>,
    /// old directory of the CSV (relation paths are relative to it)
    csv_dir: String,
}

/// Notion relation cell: `Name (Path%20id.md), Other (…)`. None if the cell isn't one.
pub fn parse_relations(cell: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    let mut rest = cell.trim();
    while !rest.is_empty() {
        let end = rest.find(".md)")?;
        let open = rest[..end].rfind(" (")?;
        let name = rest[..open].trim().trim_start_matches(',').trim().to_string();
        out.push((name, rest[open + 2..end + 3].to_string()));
        rest = rest[end + 4..].trim_start().trim_start_matches(',').trim_start();
    }
    (!out.is_empty()).then_some(out)
}

/// Columns whose values are all Yes/No (Notion checkboxes).
fn checkbox_cols(header: &[String], rows: &[Vec<String>]) -> Vec<bool> {
    (0..header.len())
        .map(|c| {
            let vals: Vec<&str> = rows.iter().filter_map(|r| r.get(c)).map(|v| v.trim()).filter(|v| !v.is_empty()).collect();
            !vals.is_empty() && vals.iter().all(|v| *v == "Yes" || *v == "No")
        })
        .collect()
}

fn link_label(s: &str) -> String {
    cell(s).replace('[', "\\[").replace(']', "\\]")
}

impl Table {
    /// A live database view (```notem-database) when every row has its own page
    /// in one folder — the rows' frontmatter holds all the data. Otherwise None.
    fn database_block(&self, from_dir: &str) -> Option<String> {
        let pages: Vec<&String> = self.rows.iter().map(|(_, p)| p.as_ref()).collect::<Option<_>>()?;
        let dir = dir_of(pages.first()?);
        if !pages.iter().all(|p| dir_of(p) == dir) {
            return None;
        }
        let raw: Vec<Vec<String>> = self.rows.iter().map(|(r, _)| r.clone()).collect();
        let checks = checkbox_cols(&self.header, &raw);
        let mut types = Vec::new();
        for (c, h) in self.header.iter().enumerate().skip(1) {
            if checks[c] {
                types.push(format!("{}: checkbox", serde_json::to_string(h).ok()?));
            } else if raw.iter().any(|r| r.get(c).map(|v| parse_relations(v).is_some()).unwrap_or(false)) {
                types.push(format!("{}: relation", serde_json::to_string(h).ok()?));
            }
        }
        let mut out = String::from("```notem-database\n");
        let source = relative(from_dir, dir);
        if !source.is_empty() {
            out.push_str(&format!("source: {}\n", serde_json::to_string(&source).ok()?));
        }
        out.push_str(&format!("title: {}\n", serde_json::to_string(&self.header[0]).ok()?));
        out.push_str(&format!("columns: {}\n", serde_json::to_string(&self.header[1..]).ok()?));
        if !types.is_empty() {
            out.push_str(&format!("types: {{{}}}\n", types.join(", ")));
        }
        out.push_str("view: table\n```\n");
        Some(out)
    }

    /// Database view if possible, else a GFM table; links are relative to `from_dir`.
    fn render(&self, from_dir: &str, lookup: &Lookup) -> String {
        if self.header.is_empty() {
            return String::new();
        }
        if !self.rows.is_empty() {
            if let Some(block) = self.database_block(from_dir) {
                return block;
            }
        }
        let raw: Vec<Vec<String>> = self.rows.iter().map(|(r, _)| r.clone()).collect();
        let checks = checkbox_cols(&self.header, &raw);
        let mut t = format!("| {} |\n", self.header.iter().map(|h| cell(h)).collect::<Vec<_>>().join(" | "));
        t.push_str(&format!("|{}\n", " --- |".repeat(self.header.len())));
        for (r, page) in &self.rows {
            let cells: Vec<String> = r
                .iter()
                .enumerate()
                .map(|(c, v)| {
                    if c == 0 {
                        return match page {
                            Some(p) => format!("[{}]({})", link_label(v), encode_link(&relative(from_dir, p))),
                            None => cell(v),
                        };
                    }
                    if checks[c] {
                        return match v.trim() {
                            "Yes" => "☑".into(),
                            "No" => "☐".into(),
                            _ => String::new(),
                        };
                    }
                    match parse_relations(v) {
                        Some(rels) => rels
                            .iter()
                            .map(|(name, target)| match lookup.resolve(&self.csv_dir, &percent_decode(target)) {
                                Some(p) => format!("[{}]({})", link_label(name), encode_link(&relative(from_dir, &p))),
                                None => cell(name),
                            })
                            .collect::<Vec<_>>()
                            .join(", "),
                        None => cell(v),
                    }
                })
                .collect();
            t.push_str(&format!("| {} |\n", cells.join(" | ")));
        }
        t
    }
}

// ---------- dates (no chrono) ----------

fn today() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let z = secs / 86_400 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

// ---------- zip reading ----------

fn read_entries(bytes: Vec<u8>, out: &mut Vec<(String, Vec<u8>)>, depth: u8) -> Result<()> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("Not a valid zip: {e}"))?;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(|e| e.to_string())?;
        if f.is_dir() {
            continue;
        }
        let Some(name) = f.enclosed_name() else { continue }; // rejects `..` / absolute paths
        let name = name.to_string_lossy().replace('\\', "/");
        if name.starts_with("__MACOSX/") || name.ends_with(".DS_Store") {
            continue;
        }
        let mut data = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut data).map_err(|e| e.to_string())?;
        if name.to_ascii_lowercase().ends_with(".zip") && depth < 2 && !name.contains('/') {
            // Notion splits big exports into Part-N.zip files at the root; zips inside pages are attachments
            read_entries(data, out, depth + 1)?;
        } else {
            out.push((name, data));
        }
    }
    Ok(())
}

// ---------- import ----------

pub fn import_notion(zip_path: &Path, dest_dir: &Path, mut progress: impl FnMut(usize, usize)) -> Result<ImportSummary> {
    let bytes = fs::read(zip_path).map_err(|e| e.to_string())?;
    let mut entries = Vec::new();
    read_entries(bytes, &mut entries, 0)?;
    if entries.is_empty() {
        return Err("The zip is empty.".into());
    }
    // Drop Notion's wrapping `Export-<uuid>/` folder.
    for e in entries.iter_mut() {
        if let Some((top, rest)) = e.0.split_once('/') {
            if top.starts_with("Export-") && !rest.is_empty() {
                e.0 = rest.to_string();
            }
        }
    }
    // Multi-part exports repeat shared files: keep the first copy of each path.
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    entries.dedup_by(|b, a| a.0 == b.0);

    // CSV dedupe: prefer `X_all.csv` over `X.csv` for the same database.
    let all_csvs: HashSet<String> = entries
        .iter()
        .filter_map(|(n, _)| {
            let base = n.rsplit('/').next()?;
            let (clean, all) = strip_id(base, true);
            all.then(|| format!("{}/{}", dir_of(n), clean))
        })
        .collect();
    entries.retain(|(n, _)| {
        let base = n.rsplit('/').next().unwrap_or(n);
        let (clean, all) = strip_id(base, true);
        !(clean.to_ascii_lowercase().ends_with(".csv") && !all && all_csvs.contains(&format!("{}/{}", dir_of(n), clean)))
    });

    // A full-page database exports as `X <id>.md` (its page) *and* `X <id>.csv`: put the table in the page.
    let page_by_stem: HashMap<(String, String), String> = entries
        .iter()
        .filter(|(n, _)| n.to_ascii_lowercase().ends_with(".md"))
        .map(|(n, _)| {
            let (clean, _) = strip_id(n.rsplit('/').next().unwrap(), true);
            ((dir_of(n).to_string(), clean[..clean.len() - 3].to_lowercase()), n.clone())
        })
        .collect();
    let mut merged: HashMap<String, String> = HashMap::new(); // csv old → page old

    // Map every old path → new (ID-free, unique) path. Directories first so children follow renames.
    let mut dir_map: HashMap<String, String> = HashMap::new();
    let mut taken: HashSet<String> = HashSet::new(); // lowercase new paths
    let mut map: HashMap<String, String> = HashMap::new();
    let mut csv_targets: Vec<String> = Vec::new(); // old csv paths
    for (old, _) in &entries {
        let parts: Vec<&str> = old.split('/').collect();
        let mut new_dir = String::new();
        let mut old_dir = String::new();
        for comp in &parts[..parts.len() - 1] {
            old_dir = if old_dir.is_empty() { comp.to_string() } else { format!("{old_dir}/{comp}") };
            let nd = match dir_map.get(&old_dir) {
                Some(d) => d.clone(),
                None => {
                    let (clean, _) = strip_id(comp, false);
                    let mut n = 1;
                    let mut cand = clean.clone();
                    loop {
                        let full = if new_dir.is_empty() { cand.clone() } else { format!("{new_dir}/{cand}") };
                        if !taken.contains(&full.to_lowercase()) {
                            taken.insert(full.to_lowercase());
                            dir_map.insert(old_dir.clone(), full.clone());
                            break full;
                        }
                        n += 1;
                        cand = with_suffix(&clean, n, false);
                    }
                }
            };
            new_dir = nd;
        }
        let base = parts[parts.len() - 1];
        let (mut clean, _) = strip_id(base, true);
        let is_csv = clean.to_ascii_lowercase().ends_with(".csv");
        if is_csv {
            let stem = clean[..clean.len() - 4].to_string();
            csv_targets.push(old.clone());
            if let Some(page) = page_by_stem.get(&(dir_of(old).to_string(), stem.to_lowercase())) {
                merged.insert(old.clone(), page.clone());
                continue; // no file of its own
            }
            clean = format!("{stem}.md");
        }
        let mut n = 1;
        let mut cand = clean.clone();
        let new = loop {
            let full = if new_dir.is_empty() { cand.clone() } else { format!("{new_dir}/{cand}") };
            if !taken.contains(&full.to_lowercase()) {
                taken.insert(full.to_lowercase());
                break full;
            }
            n += 1;
            cand = with_suffix(&clean, n, true);
        };
        map.insert(old.clone(), new);
    }
    for (csv, page) in &merged {
        let new = map[page].clone();
        map.insert(csv.clone(), new);
    }
    // links usually point at `X.csv`, but we kept `X_all.csv`
    for old in &csv_targets {
        if let Some(stripped) = old.strip_suffix("_all.csv") {
            let new = map[old].clone();
            map.entry(format!("{stripped}.csv")).or_insert(new);
        }
    }
    // links can also point at the export's folders (rare) → map them too
    for (o, n) in &dir_map {
        map.entry(o.clone()).or_insert_with(|| n.clone());
    }
    // Notion ID → new path, for links to database views (`View <id>.md`) that only exist as CSVs
    let mut ids: HashMap<String, String> = HashMap::new();
    for (old, _) in &entries {
        let base = old.rsplit('/').next().unwrap();
        let stem = base.rsplit_once('.').map(|(s, _)| s).unwrap_or(base);
        let stem = stem.strip_suffix("_all").unwrap_or(stem);
        if stem.len() >= 32 && stem.is_char_boundary(stem.len() - 32) && is_hex32(&stem[stem.len() - 32..]) {
            ids.entry(stem[stem.len() - 32..].to_string()).or_insert_with(|| map[old].clone());
        }
    }
    let lookup = Lookup { map: &map, ids: &ids };

    // Where to write: straight into dest, or a fresh subfolder if anything would clash.
    let clash = map.values().any(|p| dest_dir.join(p).exists());
    let base: PathBuf = if clash {
        let stem = format!("Notion import {}", today());
        let mut cand = dest_dir.join(&stem);
        let mut n = 2;
        while cand.exists() {
            cand = dest_dir.join(format!("{stem} ({n})"));
            n += 1;
        }
        cand
    } else {
        dest_dir.to_path_buf()
    };

    // Database rows: old row-page path → frontmatter, plus the GFM table for each CSV.
    let mut summary = ImportSummary { dest: base.to_string_lossy().into_owned(), ..Default::default() };
    let mut row_frontmatter: HashMap<String, String> = HashMap::new();
    let mut tables: HashMap<String, Table> = HashMap::new();
    let by_old: BTreeMap<&str, &[u8]> = entries.iter().map(|(n, d)| (n.as_str(), d.as_slice())).collect();
    for csv_old in &csv_targets {
        let text = String::from_utf8_lossy(by_old[csv_old.as_str()]).into_owned();
        let rows = parse_csv(&text);
        let (db_name, _) = strip_id(csv_old.rsplit('/').next().unwrap(), true);
        let title = db_name.trim_end_matches(".csv").trim_end_matches(".CSV").to_string();
        let Some(header) = rows.first().cloned() else {
            tables.insert(csv_old.clone(), Table { title, header: vec![], rows: vec![], csv_dir: dir_of(csv_old).to_string() });
            continue;
        };
        // row pages live in a sibling folder named like the database
        let parent = dir_of(csv_old);
        let mut pages_by_title: HashMap<String, String> = HashMap::new();
        for (old, _) in &entries {
            if !old.to_ascii_lowercase().ends_with(".md") {
                continue;
            }
            let d = dir_of(old);
            let folder = d.rsplit('/').next().unwrap_or(d);
            if dir_of(d) != parent && !(parent.is_empty() && !d.contains('/')) {
                continue;
            }
            if strip_id(folder, false).0 != title {
                continue;
            }
            let page_title = strip_id(old.rsplit('/').next().unwrap(), true).0;
            pages_by_title.entry(page_title.trim_end_matches(".md").to_string()).or_insert(old.clone());
        }
        let ncol = header.len();
        let mut out_rows = Vec::new();
        for r in &rows[1..] {
            let mut r = r.clone();
            r.resize(ncol, String::new());
            let page = pages_by_title.get(r[0].trim()).map(|page_old| {
                row_frontmatter.entry(page_old.clone()).or_insert_with(|| frontmatter(&header, &r, &checkbox_cols(&header, &rows[1..])));
                map[page_old].clone()
            });
            out_rows.push((r, page));
        }
        tables.insert(csv_old.clone(), Table { title, header, rows: out_rows, csv_dir: parent.to_string() });
    }
    // every name a CSV can be linked by → its table
    let mut csv_alias: HashMap<String, String> = tables.keys().map(|k| (k.clone(), k.clone())).collect();
    for k in tables.keys() {
        if let Some(stripped) = k.strip_suffix("_all.csv") {
            csv_alias.insert(format!("{stripped}.csv"), k.clone());
        }
    }
    let page_tables: HashMap<&str, &str> = merged.iter().map(|(c, p)| (p.as_str(), c.as_str())).collect();

    // Write everything (create_new: never overwrite).
    let total = entries.len();
    for (i, (old, data)) in entries.iter().enumerate() {
        let new = &map[old];
        let out = base.join(new);
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let lower = old.to_ascii_lowercase();
        if merged.contains_key(old) {
            summary.databases += 1; // written inside its page
            progress(i + 1, total);
            continue;
        }
        let bytes: Vec<u8> = if let Some(table) = tables.get(old) {
            summary.databases += 1;
            format!("# {}\n\n{}", table.title, table.render(dir_of(new), &lookup)).into_bytes()
        } else if lower.ends_with(".md") {
            summary.pages += 1;
            let text = String::from_utf8_lossy(data);
            // inline databases → placeholders, fix links, then put the tables in
            let (marked, inline) = mark_inline_databases(&text, old, &csv_alias);
            let mut linked = rewrite_links(&marked, old, new, &lookup, &mut summary.warnings);
            for (i, csv) in inline.iter().enumerate() {
                linked = linked.replace(&placeholder(i), tables[csv].render(dir_of(new), &lookup).trim_end());
            }
            if let Some(csv) = page_tables.get(old.as_str()) {
                if !inline.iter().any(|c| c == csv) {
                    let t = tables[*csv].render(dir_of(new), &lookup);
                    if !t.is_empty() {
                        linked = format!("{}\n\n{}", linked.trim_end(), t);
                    }
                }
            }
            let mut md = convert_html(&linked);
            if let Some(fm) = row_frontmatter.get(old) {
                if !md.starts_with("---") {
                    md = format!("{fm}{md}");
                }
            }
            md.into_bytes()
        } else {
            summary.attachments += 1;
            data.clone()
        };
        match fs::OpenOptions::new().write(true).create_new(true).open(&out) {
            Ok(mut f) => f.write_all(&bytes).map_err(|e| e.to_string())?,
            Err(e) => summary.warnings.push(format!("Skipped \"{new}\": {e}")),
        }
        progress(i + 1, total);
    }
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    const A: &str = "0123456789abcdef0123456789abcdef";
    const B: &str = "fedcba9876543210fedcba9876543210";
    const C: &str = "aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbb";
    const D: &str = "cccccccccccccccccccccccccccccccc";
    const E: &str = "dddddddddddddddddddddddddddddddd";
    const F: &str = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

    fn make_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            for (n, d) in files {
                z.start_file(*n, SimpleFileOptions::default()).unwrap();
                z.write_all(d).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn names() {
        assert_eq!(strip_id(&format!("Meeting notes {A}.md"), true), ("Meeting notes.md".into(), false));
        assert_eq!(strip_id(&format!("Tasks {A}_all.csv"), true), ("Tasks.csv".into(), true));
        assert_eq!(strip_id(&format!("Projects {A}"), false), ("Projects".into(), false));
        assert_eq!(strip_id("Plain.md", true), ("Plain.md".into(), false));
        assert_eq!(strip_id(A, false), (A.into(), false)); // nothing left → keep
        assert_eq!(percent_decode("My%20Page%20(1).md"), "My Page (1).md");
        assert_eq!(encode_link("a b/(c).md"), "a%20b/%28c%29.md");
        assert_eq!(relative("x/y", "x/z/f.md"), "../z/f.md");
        assert_eq!(relative("", "a/b.md"), "a/b.md");
    }

    #[test]
    fn csv_parse() {
        let rows = parse_csv("\u{feff}Name,Tags\n\"Hello, world\",\"a \"\"b\"\"\"\nLine,\"multi\nline\"\n");
        assert_eq!(rows, vec![vec!["Name", "Tags"], vec!["Hello, world", "a \"b\""], vec!["Line", "multi\nline"]]);
    }

    #[test]
    fn full_import() {
        let t = tempfile::tempdir().unwrap();
        let home = format!(
            "# Home\n\nSee [Child](Home%20{A}/Child%20{B}.md) and [web](https://notion.so/x).\n\n![pic](Home%20{A}/photo.png)\n\n<aside>\n💡 Tip text\n\n</aside>\n\n[Tasks](Home%20{A}/Tasks%20{C}.csv)\n[gone](Nope%20{E}.md)\n"
        );
        let child = format!("# Child\n\nBack to [Home](../Home%20{A}.md)\n");
        let csv = "Name,Status,Due\nWrite spec,Done,2024-01-02\n\"Ship, it\",Todo,\n";
        let row = "# Write spec\n\nStatus: Done\n\nBody\n";
        let zip = make_zip(&[
            (&format!("Export-xyz/Home {A}.md"), home.as_bytes()),
            (&format!("Export-xyz/Home {A}/Child {B}.md"), child.as_bytes()),
            (&format!("Export-xyz/Home {A}/photo.png"), b"PNG"),
            (&format!("Export-xyz/Home {A}/Tasks {C}.csv"), b"Name\nonly-partial\n"),
            (&format!("Export-xyz/Home {A}/Tasks {C}_all.csv"), csv.as_bytes()),
            (&format!("Export-xyz/Home {A}/Tasks {C}/Write spec {D}.md"), row.as_bytes()),
        ]);
        // nested Part zip like big Notion exports
        let outer = make_zip(&[("Part-1.zip", &zip)]);
        let zp = t.path().join("export.zip");
        fs::write(&zp, outer).unwrap();
        let dest = t.path().join("vault");
        fs::create_dir_all(&dest).unwrap();

        let mut last = (0, 0);
        let s = import_notion(&zp, &dest, |d, n| last = (d, n)).unwrap();
        assert_eq!((s.pages, s.databases, s.attachments), (3, 1, 1));
        assert_eq!(last, (5, 5));
        assert_eq!(s.warnings.len(), 1, "{:?}", s.warnings);
        assert!(s.warnings[0].contains("Nope"));

        let home = fs::read_to_string(dest.join("Home.md")).unwrap();
        assert!(home.contains("[Child](Home/Child.md)"), "{home}");
        assert!(home.contains("![pic](Home/photo.png)"));
        // inline database: embedded table under a bold link, row links relative to Home.md
        assert!(home.contains("**[Tasks](Home/Tasks.md)**\n\n| Name | Status | Due |\n| --- | --- | --- |\n| [Write spec](Home/Tasks/Write%20spec.md) | Done | 2024-01-02 |"), "{home}");
        assert!(home.contains("https://notion.so/x"));
        assert!(home.contains("> [!note]\n> 💡 Tip text"), "{home}");
        let child = fs::read_to_string(dest.join("Home/Child.md")).unwrap();
        assert!(child.contains("[Home](../Home.md)"), "{child}");
        assert_eq!(fs::read(dest.join("Home/photo.png")).unwrap(), b"PNG");

        let table = fs::read_to_string(dest.join("Home/Tasks.md")).unwrap();
        assert!(table.starts_with("# Tasks\n\n| Name | Status | Due |\n| --- | --- | --- |\n"), "{table}");
        assert!(table.contains("| [Write spec](Tasks/Write%20spec.md) | Done | 2024-01-02 |"), "{table}");
        assert!(table.contains("| Ship, it | Todo |  |"), "{table}");
        let rowp = fs::read_to_string(dest.join("Home/Tasks/Write spec.md")).unwrap();
        assert!(rowp.starts_with("---\nName: Write spec\nStatus: Done\nDue: 2024-01-02\n---\n# Write spec"), "{rowp}");

        // second import clashes → goes into a new subfolder, nothing overwritten
        let s2 = import_notion(&zp, &dest, |_, _| {}).unwrap();
        assert!(s2.dest.contains("Notion import "), "{}", s2.dest);
        assert!(Path::new(&s2.dest).join("Home.md").exists());
        assert_eq!(fs::read_to_string(dest.join("Home.md")).unwrap(), home);
    }

    /// The patterns from a real workspace export.
    #[test]
    fn real_export_quirks() {
        let t = tempfile::tempdir().unwrap();
        let attachment_zip = make_zip(&[("font.ttf", b"TTF"), ("README.txt", b"r")]);
        // full-page database: page + CSV with the same name; a linked view pointing at `View <id>.md`
        let crm_page = format!("# CRM\n\n> [!note]\n> Intro callout\n\nSee [All tasks](CRM/All%20tasks%20{F}.md)\n");
        let crm_csv = format!("Name,Done,Owner\nCall Bob,Yes,Bob (CRM/People/Bob%20{E}.md)\nEmail,No,\n");
        let view_csv = "Name\nX\n";
        let bob = "# Bob\n";
        let part = make_zip(&[
            (&format!("Export-0000/CRM {A}.md"), crm_page.as_bytes()),
            (&format!("Export-0000/CRM {A}.csv"), crm_csv.as_bytes()),
            (&format!("Export-0000/CRM {A}/All tasks {F}.csv"), view_csv.as_bytes()),
            (&format!("Export-0000/CRM {A}/People/Bob {E}.md"), bob.as_bytes()),
            (&format!("Export-0000/CRM {A}/Call Bob {B}.md"), b"# Call Bob\n"),
            (&format!("Export-0000/CRM {A}/1.png"), b"P1"),
            (&format!("Export-0000/attachments/u1/Fonts.zip"), &attachment_zip),
        ]);
        // two parts that both contain the same image (duplicates)
        let part2 = make_zip(&[(&format!("Export-0000/CRM {A}/1.png"), b"P1")]);
        let outer = make_zip(&[("Part-1.zip", &part), ("Part-2.zip", &part2)]);
        let zp = t.path().join("e.zip");
        fs::write(&zp, outer).unwrap();
        let dest = t.path().join("v");
        fs::create_dir_all(&dest).unwrap();
        let s = import_notion(&zp, &dest, |_, _| {}).unwrap();
        assert!(s.warnings.is_empty(), "{:?}", s.warnings);

        // Export- folder stripped, no `(2)` duplicates, attachment zip kept as a file
        assert!(dest.join("CRM.md").exists() && !dest.join("CRM (2).md").exists());
        assert!(!dest.join("Export-0000").exists());
        assert!(dest.join("attachments/u1/Fonts.zip").exists() && !dest.join("font.ttf").exists());
        assert!(dest.join("CRM/1.png").exists() && !dest.join("CRM/1 (2).png").exists());

        let crm = fs::read_to_string(dest.join("CRM.md")).unwrap();
        // page text kept, table appended, view link resolved through its CSV
        assert!(crm.contains("> Intro callout"), "{crm}");
        assert!(crm.contains("[All tasks](CRM/All%20tasks.md)"), "{crm}");
        assert!(crm.contains("| Name | Done | Owner |"), "{crm}");
        // relation → link, checkbox → ☑ / ☐, row link
        assert!(crm.contains("| [Call Bob](CRM/Call%20Bob.md) | ☑ | [Bob](CRM/People/Bob.md) |"), "{crm}");
        assert!(crm.contains("| Email | ☐ |  |"), "{crm}");
        let row = fs::read_to_string(dest.join("CRM/Call Bob.md")).unwrap();
        assert!(row.starts_with("---\nName: Call Bob\nDone: true\nOwner: Bob\n---\n"), "{row}");
    }

    #[test]
    fn database_with_all_row_pages_becomes_a_view() {
        let t = tempfile::tempdir().unwrap();
        let csv = format!("Name,Status,Done,Owner\nA,Todo,Yes,Bob (People/Bob%20{E}.md)\nB,Done,No,\n");
        let zip = make_zip(&[
            (&format!("Tasks {A}.csv"), csv.as_bytes()),
            (&format!("Tasks {A}/A {B}.md"), b"# A\n"),
            (&format!("Tasks {A}/B {C}.md"), b"# B\n"),
            (&format!("People/Bob {E}.md"), b"# Bob\n"),
        ]);
        let zp = t.path().join("e.zip");
        fs::write(&zp, zip).unwrap();
        let dest = t.path().join("v");
        fs::create_dir_all(&dest).unwrap();
        let s = import_notion(&zp, &dest, |_, _| {}).unwrap();
        assert!(s.warnings.is_empty(), "{:?}", s.warnings);
        let db = fs::read_to_string(dest.join("Tasks.md")).unwrap();
        assert_eq!(
            db,
            "# Tasks\n\n```notem-database\nsource: \"Tasks\"\ntitle: \"Name\"\ncolumns: [\"Status\",\"Done\",\"Owner\"]\ntypes: {\"Done\": checkbox, \"Owner\": relation}\nview: table\n```\n"
        );
        let a = fs::read_to_string(dest.join("Tasks/A.md")).unwrap();
        assert!(a.starts_with("---\nName: A\nStatus: Todo\nDone: true\nOwner: Bob\n---\n"), "{a}");
    }

    #[test]
    fn relations_parse() {
        assert_eq!(
            parse_relations("A (x%20id.md), B, c (y.md)"),
            Some(vec![("A".into(), "x%20id.md".into()), ("B, c".into(), "y.md".into())])
        );
        assert_eq!(parse_relations("plain text (not a link)"), None);
        assert_eq!(parse_relations(""), None);
    }

    #[test]
    fn name_clash_gets_suffix() {
        let t = tempfile::tempdir().unwrap();
        let zip = make_zip(&[(&format!("Notes {A}.md"), b"a"), (&format!("Notes {B}.md"), b"b")]);
        let zp = t.path().join("e.zip");
        fs::write(&zp, zip).unwrap();
        let dest = t.path().join("v");
        fs::create_dir_all(&dest).unwrap();
        import_notion(&zp, &dest, |_, _| {}).unwrap();
        assert_eq!(fs::read_to_string(dest.join("Notes.md")).unwrap(), "a");
        assert_eq!(fs::read_to_string(dest.join("Notes (2).md")).unwrap(), "b");
    }

    #[test]
    fn date_format() {
        let d = today();
        assert_eq!(d.len(), 10);
        assert!(d.starts_with("20"));
    }
}

# Notem — build spec

Notem is a free, open-source, minimal Mac notes app.
It works like Obsidian (your notes are plain `.md` files in any folder you choose) and writes like Notion (type `/` to add a heading, table, to-do and so on).
Nothing is sold, there are no accounts and no cloud. It's distributed through GitHub Releases.

## Principles (don't break these)
1. **Files are the truth.** Every note is a plain `.md` file on disk. No database and no custom format. If someone deletes Notem, their notes still open in any other editor.
2. **Light and fast.** Target an app under 15 MB, a cold start under 1 s, and typing with no lag in a 5,000-note folder.
3. **Minimal UI.** A sidebar and an editor. Settings go in a small modal. No ribbons, panels or plugin system in v1.
4. **Never lose data.** Autosave, write atomically (write to a temp file, then rename), and pick up outside edits without overwriting them.

## Stack
- **Shell:** Tauri 2 (Rust backend), with macOS as the target. Keep the code cross-platform-friendly.
- **Frontend:** React + TypeScript + Vite, styled with Tailwind.
- **Editor:** TipTap (ProseMirror) with Markdown in and out through `@tiptap/markdown` or `tiptap-markdown`. Choose TipTap over BlockNote because its Markdown round-trip is more faithful.
- **Rust crates:** `ignore` (fast folder walking that respects `.gitignore`), `notify` (watches files for changes), `zip` (Notion import), `serde`.
- **Tauri plugins:** `dialog` (folder picker), `fs`, `store` (remembers the last folder), `updater` (later).

## v1 features

### 1. Open any folder and show it in a sidebar
- On first launch, show "Open folder…". Remember the last folder and reopen it on launch.
- The sidebar shows a file tree of `.md` files and folders, and hides dotfiles, `.obsidian`, `node_modules` and `.git`.
- Right-click a file or folder to create a new note, create a new folder, rename it, or move it to Trash (use the system Trash, never a hard delete).
- Files can be dragged between folders.
- The tree updates live when files change outside the app (through `notify`).
- An existing Obsidian vault must open and work with no changes needed.

### 2. Notion-style editor
- WYSIWYG editing that saves as clean Markdown.
- Typing `/` opens a filterable menu for: Text, Heading 1/2/3, Bulleted list, Numbered list, To-do, Quote, Code block, Divider, Table, Callout (saved as an Obsidian-style `> [!note]` callout), and Image (copied into an `attachments/` folder).
- Markdown shortcuts work as you type: `# `, `- `, `[] `, `> `, ``` ``` ```, `---`.
- A small toolbar appears when text is selected, with Bold, Italic, Strike, Code and Link.
- Tables can have rows and columns added and removed, and are saved as GFM tables.
- `[[wikilinks]]` show as clickable links that open the linked note, and typing `[[` suggests note names.
- YAML frontmatter is kept exactly as it is: show it as a collapsible "Properties" block and never rewrite it.
- Notes autosave 500 ms after typing stops, with atomic writes.
- There's a toggle for the raw Markdown source (⌘⇧M).
- Round-trip rule: opening a file and saving it without edits must leave the file byte-for-byte unchanged. Add tests for this.

### 3. Import a Notion export
- Use the menu item File → Import Notion export…, choose the `.zip` file from Notion (Markdown & CSV export, with subpages included), then choose the folder to import into.
- Unzip the file in Rust and then:
  - Remove Notion's 32-character IDs from file and folder names (`Meeting notes 1a2b…f9.md` becomes `Meeting notes.md`). If two names clash, add ` (2)`.
  - Rewrite internal links so they point at the renamed files, using relative Markdown links or `[[wikilinks]]`.
  - Turn each database CSV into a `.md` file holding a GFM table, and give each database row page frontmatter built from its columns.
  - Move images and attachments next to their notes and fix their links.
  - Turn leftover HTML into Markdown where possible and keep it as-is otherwise.
- Show a progress bar and a summary at the end ("Imported 312 pages, 4 databases, 2 warnings"), plus a link to view the warnings.
- Never touch files that already exist in the destination folder. If anything clashes, import into a new subfolder called `Notion import <date>/` instead.

### 4. Fast search
- ⌘P opens quick open, which fuzzy-matches note titles.
- ⌘⇧F opens full-text search, which runs in Rust (walk with `ignore`, then do a case-insensitive search) and returns the file, line and a highlighted snippet. Clicking a result opens the note at that line.
- Searching a 5,000-note folder must take under 200 ms. Keep an in-memory index of titles that updates through the watcher.

## UI
- Native macOS window with a transparent titlebar and the traffic lights in place.
- One clean font (the system font, or Inter), a max editor width of about 720 px, and lots of white space.
- Light and dark themes that follow the system setting.
- Keyboard shortcuts: ⌘N new note, ⌘P quick open, ⌘⇧F search, ⌘\ toggle sidebar, ⌘, settings, ⌘⇧M source mode.

## Out of scope for v1
Sync, mobile, plugins, graph view, AI, collaboration, Notion-style database views, Windows/Linux builds.

## Project structure
```
notem/
  src/              React app (components/, editor/, sidebar/, search/)
  src-tauri/        Rust backend (commands: list_tree, read_note, write_note,
                    rename, trash, search, import_notion, watch_folder)
  .github/workflows/release.yml
  README.md
```

## Build and release
- Development: `npm install`, then `npm run tauri dev`. You need Rust (from rustup), Node 20+ and the Xcode Command Line Tools.
- Release: GitHub Actions with `tauri-apps/tauri-action` builds a universal macOS `.dmg` when a `v*` tag is pushed, and attaches it to a GitHub Release.
- The app isn't signed at first. The README must explain the first launch: right-click → Open, or `xattr -dr com.apple.quarantine /Applications/Notem.app`.
- Later: an Apple Developer ID for signing and notarizing, a Homebrew cask, and auto-updates through the Tauri updater.

## Milestones (build in this order, one per PR)
1. Scaffold Tauri + React, open a folder, show the sidebar tree, open and save notes in a plain textarea.
2. TipTap editor with Markdown round-trip, plus tests for byte-for-byte unchanged files.
3. Slash menu, selection toolbar, tables, callouts, images.
4. Wikilinks and frontmatter handling.
5. Quick open and full-text search.
6. File watcher and outside-edit handling.
7. Notion importer, tested with a real export zip.
8. GitHub Actions release, README and app icon.

## Definition of done for v1
- An existing Obsidian vault opens, and editing it never corrupts a file.
- A real Notion export imports with working links and images.
- The `.dmg` downloads from GitHub Releases and installs on a clean Mac.

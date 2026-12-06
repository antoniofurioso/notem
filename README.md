<p align="center">
  <img src="docs/icon.png" width="128" alt="Notem icon" />
</p>

<h1 align="center">Notem</h1>

<p align="center">
  A free, open-source, minimal Mac notes app.<br/>
  Your notes are plain <code>.md</code> files in any folder you choose. No accounts, no cloud, no lock-in.
</p>

<p align="center">
  <img src="docs/screenshot.png" width="800" alt="Notem screenshot" />
</p>

## Why Notem

- **Writes like Notion.** Type `/` for headings, lists, to-dos, quotes, code, dividers, tables and images. Select text for a bold / italic / strike / code / link toolbar. Paste or drop images; they're copied into an `attachments/` folder next to the note. Markdown shortcuts (`# `, `- `, `[] `, `> `, ```` ``` ````, `---`) work as you type.
- **Files are the truth.** Every note is a plain Markdown file on disk. Delete Notem and your notes still open in any editor.
- **Works with your Obsidian vault.** Open an existing vault as-is.
- **Light and fast.** ~5 MB app, native window, built with Tauri.
- **Never loses data.** Autosave 500 ms after you stop typing, atomic writes, deletes go to the system Trash.

<p align="center">
  <img src="docs/slash-menu.png" width="640" alt="Slash menu" />
</p>

## Install

1. Download the latest `Notem_x.y.z_universal.dmg` from [Releases](../../releases).
2. Open the `.dmg` and drag **Notem** into **Applications**.
3. First launch: Notem isn't signed yet, so macOS will block it. Either
   - right-click **Notem.app** in Applications → **Open** → **Open**, or
   - run once in Terminal:
     ```bash
     xattr -dr com.apple.quarantine /Applications/Notem.app
     ```
4. Click **Open folder…** and pick the folder with your notes (or an empty one).

Requires macOS 11 or later (Apple Silicon and Intel).

## Use

| Shortcut | Action |
| --- | --- |
| ⌘N | New note |
| ⌘O | Open folder |
| ⌘\ | Toggle sidebar |
| ⌘⇧M | Toggle Markdown source |
| ⌘, | Settings (light / dark / system theme) |
| / | Block menu |
| ⌘S | Save now (it autosaves anyway) |

Right-click in the sidebar to create notes and folders, rename, or move to Trash. Drag notes and folders to move them.

## Roadmap

- [x] Open a folder, sidebar tree, autosaving editor
- [x] Notion-style WYSIWYG editor (files untouched unless you edit)
- [x] `/` slash menu, light / dark theme
- [x] Selection toolbar with links, GFM tables, images
- [ ] Callouts
- [ ] `[[wikilinks]]` and frontmatter properties
- [ ] Quick open (⌘P) and full-text search (⌘⇧F)
- [ ] Live file watching
- [ ] Notion export importer

## Build from source

Needs [Rust](https://rustup.rs), Node 20+ and the Xcode Command Line Tools.

```bash
git clone https://github.com/antoniofurioso/notem.git
cd notem
npm install
npm run tauri dev
```

Release build: `npm run tauri build`. Tests: `npm test` (Markdown round-trip) and `cd src-tauri && cargo test`.

Releases are built by GitHub Actions when a `v*` tag is pushed.

## License

MIT

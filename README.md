<p align="center">
  <img src="docs/icon.png" width="128" alt="Notem icon" />
</p>

<h1 align="center">Notem</h1>

<p align="center">
  A free, open-source alternative to Obsidian and Notion.<br/>
  Your notes are plain <code>.md</code> files in any folder you choose. No accounts, no cloud, no lock-in.
</p>

<p align="center">
  <img src="docs/screenshot.png" width="800" alt="Notem screenshot" />
</p>

## Why Notem

- **Writes like Notion.** Type `/` for headings, lists, to-dos, quotes, code, dividers, tables and images. Select text for a bold / italic / strike / code / link toolbar. Paste or drop images; they're copied into an `attachments/` folder next to the note. Markdown shortcuts (`# `, `- `, `[] `, `> `, ```` ``` ````, `---`) work as you type.
- **Databases, like Notion.** Type `/database` (or import from Notion) for a table, gallery or board of the notes in a folder. Columns are each note's properties (select, multi-select, date, checkbox, number, URL, relation): edit cells in place, resize columns, wrap rows, sort, search, hide or delete a property, drag cards between board columns. It's all plain frontmatter in the notes; the view settings sit in a small code block.
- **Images and PDFs.** They show in the sidebar and open in tabs (PNG, JPEG, GIF, WebP, SVG, AVIF, HEIC, TIFF, BMP, PDF), with "Open in Preview" and "Show in Finder". `![[image.png]]` embeds show the image inside the note. You can hide them from the sidebar in Settings.
- **Obsidian-friendly.** `[[wikilinks]]` are clickable (typing `[[` suggests notes), `> [!note]` callouts render as callouts, YAML frontmatter is kept byte-for-byte in a collapsible Properties block.
- **Workspaces.** Keep several folders (like Obsidian vaults) and switch between them from the sidebar header or ⌘⌥O. Each remembers its own tabs.
- **Tabs, split view and outline.** Open notes in tabs (⌘-click or ⌘T), view two side by side (⌘⌥\\), and show a clickable table of contents on the right (⌘⇧O). Your tabs come back when you reopen the folder.
- **Fast search.** ⌘P fuzzy-finds notes by title; ⌘⇧F searches every note's text in Rust (~50 ms over 5,000 notes) and jumps to the match.
- **Imports Notion.** File → Import Notion export… turns a Notion "Markdown & CSV" zip into clean Markdown: IDs stripped from names, links and images fixed, databases become tables (shown right inside the page that contained them), row pages get frontmatter. Links between pages work: click to open, web links open in your browser.
- **Live.** Changes made by other apps (Obsidian, git, sync) show up instantly; if you were mid-edit, Notem asks instead of overwriting.
- **Files are the truth.** Every note is a plain Markdown file on disk. Delete Notem and your notes still open in any editor.
- **Works with your Obsidian vault.** Open an existing vault as-is.
- **Light and fast.** ~5 MB app, native window, built with Tauri.
- **Never loses data.** Autosave 500 ms after you stop typing, atomic writes, deletes go to the system Trash.

<p align="center">
  <img src="docs/split-view.png" width="800" alt="Split view with outline" />
</p>

<p align="center">
  <img src="docs/slash-menu.png" width="640" alt="Slash menu" />
</p>

## Install

**With Homebrew:**

```bash
brew trust antoniofurioso/notem
brew install --cask antoniofurioso/notem/notem
```

**Or by hand:**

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

**Updates:** from 0.7.0 on, Notem checks GitHub for new versions and offers to install them (Notem → Check for Updates…, or turn automatic checks off in Settings). Updates are signed, and the app refuses one that isn't.

## Use

| Shortcut | Action |
| --- | --- |
| ⌘N | New note |
| ⌘T / ⌘W | New tab / close tab |
| ⌘⇧] / ⌘⇧[ or ⌃Tab | Next / previous tab (⌘1…9 jumps) |
| ⌘⌥\\ | Split right |
| ⌘⇧O | Outline (table of contents) |
| ⌘P | Quick open |
| ⌘⇧F | Search in all notes |
| ⌘O | Add workspace (open a folder) |
| ⌘⌥O | Switch workspace |
| ⌘\ | Toggle sidebar |
| ⌘⇧M | Toggle Markdown source |
| ⌘, | Settings (light / dark / system theme) |
| / | Block menu |
| [[ | Link to a note |
| ⌘S | Save now (it autosaves anyway) |

Right-click in the sidebar to create notes and folders, rename, or move to Trash. Drag notes and folders to move them.

## Import from Notion

1. In Notion: **Settings → Export all workspace content** (or a page's **⋯ → Export**), format **Markdown & CSV**, include subpages.
2. In Notem: **File → Import Notion export…**, pick the `.zip`, then the folder to import into.
3. Notem never overwrites anything: if a name already exists it imports into a new `Notion import <date>/` folder. Links it couldn't resolve are listed under **View warnings**.

## Build from source

Needs [Rust](https://rustup.rs), Node 20+ and the Xcode Command Line Tools.

```bash
git clone https://github.com/antoniofurioso/notem.git
cd notem
npm install
npm run tauri dev
```

Local app build: `npm run app` (puts `Notem.app` in `src-tauri/target/release/bundle/macos/`, no signing key needed). Tests: `npm test` (Markdown round-trip) and `cd src-tauri && cargo test`.

### Releasing

1. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, commit, push a `v*` tag. GitHub Actions builds the universal `.dmg`, the signed update bundle and `latest.json`.
2. When the release is up: `scripts/bump-cask.sh <version>` points the Homebrew cask at it.

The update-signing key lives in `~/.tauri/notem.key` (keep a backup: without it, installed apps can't be updated) and in the repo secrets `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Its public half is in `tauri.conf.json`.

## License

MIT

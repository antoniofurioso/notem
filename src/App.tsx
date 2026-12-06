import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, message } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { Settings as SettingsIcon, Code2, Search } from "lucide-react";
import { Sidebar, SidebarActions } from "./sidebar/Sidebar";
import { PlainEditor } from "./editor/PlainEditor";
import { NoteEditor } from "./editor/NoteEditor";
import { Settings } from "./components/Settings";
import { ImportDialog, ImportState } from "./components/ImportDialog";
import { QuickOpen } from "./search/QuickOpen";
import { Jump, SearchPanel } from "./search/SearchPanel";
import { Theme, applyTheme, loadTheme, saveTheme, store } from "./lib/settings";
import { useNote, SaveStatus } from "./editor/useNote";
import { resolveHref, resolveWikilink } from "./editor/obsidian";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, TreeNode, baseName, flattenNotes, isWithin, noteTitle, parentDir } from "./lib/api";

const showError = (e: unknown) => message(String(e), { title: "Notem", kind: "error" });

type Panel = null | "settings" | "quick-open" | "search";

export default function App() {
  const [root, setRoot] = useState<string | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [booting, setBooting] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const note = useNote();
  const [theme, setThemeState] = useState<Theme>("system");
  const [panel, setPanel] = useState<Panel>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [jump, setJump] = useState<Jump | null>(null);
  const [importState, setImportState] = useState<ImportState | null>(null);

  useEffect(() => {
    applyTheme("system");
    loadTheme().then((t) => {
      setThemeState(t);
      applyTheme(t);
    });
  }, []);

  const setTheme = (t: Theme) => {
    setThemeState(t);
    applyTheme(t);
    saveTheme(t);
  };

  const refresh = useCallback(async () => {
    try {
      setTree(await api.listTree());
    } catch (e) {
      console.error(e);
    }
  }, []);

  const loadFolder = useCallback(
    async (path: string) => {
      await note.open(null);
      const canonical = await api.openFolder(path);
      setRoot(canonical);
      await refresh();
      const s = await store();
      await s.set("lastFolder", canonical);
      const last = await s.get<Record<string, string>>("lastNote");
      const lastNote = last?.[canonical];
      if (lastNote) note.open(lastNote).catch(() => {});
    },
    [note.open, refresh],
  );

  const pickFolder = useCallback(async () => {
    const picked = await openDialog({ directory: true, multiple: false, title: "Open folder" });
    if (typeof picked === "string") await loadFolder(picked).catch(showError);
  }, [loadFolder]);

  // Reopen last folder on launch.
  useEffect(() => {
    (async () => {
      const last = await (await store()).get<string>("lastFolder");
      if (last) await loadFolder(last).catch(() => {});
      setBooting(false);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember the last open note per folder.
  useEffect(() => {
    if (!root || !note.path) return;
    (async () => {
      const s = await store();
      const m = (await s.get<Record<string, string>>("lastNote")) ?? {};
      m[root] = note.path!;
      await s.set("lastNote", m);
    })();
  }, [root, note.path]);

  // File watcher: refresh the tree, and reload / flag the open note if it changed elsewhere.
  const live = useRef({ notePath: note.path, root, externalChange: note.externalChange, refresh });
  live.current = { notePath: note.path, root, externalChange: note.externalChange, refresh };
  useEffect(() => {
    let timer: number | undefined;
    const un = listen<string[]>("vault-changed", (e) => {
      const { notePath, root: r } = live.current;
      if (notePath && e.payload.some((p) => p === notePath || p === r)) live.current.externalChange();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => live.current.refresh(), 100);
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  const notes = useMemo(() => flattenNotes(tree), [tree]);
  const noteRefs = useMemo(() => {
    const count = new Map<string, number>();
    notes.forEach((p) => count.set(noteTitle(p).toLowerCase(), (count.get(noteTitle(p).toLowerCase()) ?? 0) + 1));
    return notes.map((p) => {
      const title = noteTitle(p);
      const rel = root ? p.slice(root.length + 1).replace(/\.md$/i, "") : title;
      // like Obsidian: shortest unique link text
      return { title, rel: count.get(title.toLowerCase()) === 1 ? title : rel };
    });
  }, [notes, root]);

  const openNote = useCallback(
    (p: string, j: Jump | null = null) => {
      setJump(j);
      return note.open(p).catch(showError);
    },
    [note.open],
  );

  const linkExists = useCallback(
    (target: string) => !!root && !!note.path && resolveWikilink(target, notes, note.path, root) !== null,
    [notes, note.path, root],
  );

  const openLink = useCallback(
    async (target: string) => {
      if (!root || !note.path) return;
      const hit = resolveWikilink(target, notes, note.path, root);
      if (hit) return openNote(hit);
      // missing note: create it (like Obsidian), next to the current note
      try {
        const name = baseName(target.replace(/\.md$/i, "")) || "Untitled";
        const p = await api.createNote(parentDir(note.path), name);
        await refresh();
        await openNote(p);
      } catch (e) {
        showError(e);
      }
    },
    [notes, note.path, root, openNote, refresh],
  );

  const openHref = useCallback(
    (href: string) => {
      if (!root || !note.path) return;
      const t = resolveHref(href, note.path, root, notes);
      if (!t) return;
      if (t.kind === "web") openUrl(t.url).catch(showError);
      else if (t.kind === "note") openNote(t.path);
      else showError(`"${t.path.slice(root.length + 1)}" isn't a note in this folder.`);
    },
    [notes, note.path, root, openNote],
  );

  const actions: SidebarActions = {
    open: (p) => openNote(p),
    newNote: async (dir) => {
      try {
        const p = await api.createNote(dir);
        await refresh();
        await openNote(p);
        setRenaming(p);
      } catch (e) {
        showError(e);
      }
    },
    newFolder: async (dir) => {
      try {
        const p = await api.createFolder(dir);
        await refresh();
        setRenaming(p);
      } catch (e) {
        showError(e);
      }
    },
    rename: async (path, newName) => {
      try {
        await note.flush();
        const to = await api.rename(path, newName);
        note.relocated(path, to);
      } catch (e) {
        showError(e);
      }
      refresh();
    },
    move: async (path, destDir) => {
      try {
        await note.flush();
        const to = await api.movePath(path, destDir);
        note.relocated(path, to);
      } catch (e) {
        showError(e);
      }
      refresh();
    },
    trash: async (path) => {
      try {
        await note.flush();
        await api.trash(path);
        if (note.path && isWithin(note.path, path)) await note.open(null);
      } catch (e) {
        showError(e);
      }
      refresh();
    },
  };

  const importNotion = async () => {
    if (!root) return showError("Open a folder first.");
    const zip = await openDialog({ title: "Choose the Notion export (.zip)", filters: [{ name: "Notion export", extensions: ["zip"] }] });
    if (typeof zip !== "string") return;
    const dest = await openDialog({ title: "Import into which folder?", directory: true, defaultPath: root });
    if (typeof dest !== "string") return;
    setImportState({ phase: "running", done: 0, total: 0 });
    const un = await listen<{ done: number; total: number }>("import-progress", (e) =>
      setImportState({ phase: "running", ...e.payload }),
    );
    try {
      const summary = await api.importNotion(zip, dest);
      setImportState({ phase: "done", summary, root });
      refresh();
    } catch (e) {
      const msg = String(e).includes("outside") ? "Pick a folder inside the open folder." : String(e);
      setImportState({ phase: "error", error: msg });
    } finally {
      un();
    }
  };

  /** Menu bar items and keyboard shortcuts both land here. */
  const runCommand = (id: string) => {
    switch (id) {
      case "settings":
        return setPanel((p) => (p === "settings" ? null : "settings"));
      case "quick-open":
        return root && setPanel((p) => (p === "quick-open" ? null : "quick-open"));
      case "search":
        return root && setPanel((p) => (p === "search" ? null : "search"));
      case "source-mode":
        return setSourceMode((v) => !v);
      case "toggle-sidebar":
        return setSidebarOpen((v) => !v);
      case "new-note":
        return root && actions.newNote(note.path ? parentDir(note.path) : root);
      case "open-folder":
        return pickFolder();
      case "import-notion":
        return importNotion();
    }
  };
  const runRef = useRef(runCommand);
  runRef.current = runCommand;

  useEffect(() => {
    const un = listen<string>("menu", (e) => runRef.current(e.payload));
    return () => {
      un.then((f) => f());
    };
  }, []);

  // Keyboard fallback (the native menu normally handles these accelerators first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const k = e.key.toLowerCase();
      const id =
        k === "," ? "settings"
        : k === "p" && !e.shiftKey ? "quick-open"
        : k === "f" && e.shiftKey ? "search"
        : k === "m" && e.shiftKey ? "source-mode"
        : e.key === "\\" ? "toggle-sidebar"
        : k === "n" && !e.shiftKey ? "new-note"
        : k === "o" && !e.shiftKey ? "open-folder"
        : null;
      if (id) {
        e.preventDefault();
        runRef.current(id);
      } else if (k === "s") {
        e.preventDefault();
        note.flush();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [note.flush]);

  if (booting) return <div className="h-full bg-white dark:bg-neutral-900" />;

  if (!root || !tree) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-white text-neutral-800 dark:bg-neutral-900 dark:text-neutral-100">
        <div data-tauri-drag-region className="fixed inset-x-0 top-0 h-12" />
        <h1 className="text-2xl font-semibold tracking-tight">Notem</h1>
        <p className="text-sm text-neutral-500">Your notes are plain Markdown files in a folder you choose.</p>
        <button
          onClick={pickFolder}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
        >
          Open folder…
        </button>
      </div>
    );
  }

  const iconBtn = "rounded-md p-1.5 hover:bg-black/[.05] dark:hover:bg-white/[.08]";

  return (
    <div className="flex h-full bg-white text-neutral-800 dark:bg-neutral-900 dark:text-neutral-100">
      {sidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r border-black/[.06] bg-neutral-50 dark:border-white/[.06] dark:bg-neutral-950/40">
          <div data-tauri-drag-region className="h-12 shrink-0" />
          <button
            onClick={() => setPanel("quick-open")}
            className="mx-3 mb-2 flex items-center gap-2 rounded-md border border-black/[.06] bg-white px-2.5 py-1.5 text-left text-[13px] text-neutral-400 hover:text-neutral-600 dark:border-white/[.06] dark:bg-white/[.04] dark:hover:text-neutral-300"
          >
            <Search size={14} />
            <span className="flex-1">Search notes</span>
            <span className="text-[11px]">⌘P</span>
          </button>
          <div className="min-h-0 flex-1">
            <Sidebar tree={tree} activePath={note.path} renaming={renaming} setRenaming={setRenaming} actions={actions} />
          </div>
        </aside>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <header
          data-tauri-drag-region
          className={`flex h-12 shrink-0 items-center justify-between gap-3 pr-4 text-[13px] text-neutral-500 ${sidebarOpen ? "pl-4" : "pl-24"}`}
        >
          <span data-tauri-drag-region className="truncate">
            {note.path ? noteTitle(note.path) : ""}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <StatusDot status={note.status} />
            <button title="Search in all notes (⌘⇧F)" onClick={() => setPanel("search")} className={iconBtn}>
              <Search size={16} strokeWidth={1.75} />
            </button>
            {note.path && (
              <button
                title="Markdown source (⌘⇧M)"
                onClick={() => setSourceMode((v) => !v)}
                className={`${iconBtn} ${sourceMode ? "text-blue-500" : ""}`}
              >
                <Code2 size={16} strokeWidth={1.75} />
              </button>
            )}
            <button title="Settings (⌘,)" onClick={() => setPanel("settings")} className={iconBtn}>
              <SettingsIcon size={16} strokeWidth={1.75} />
            </button>
          </div>
        </header>
        {note.conflict && (
          <div className="mx-auto mb-2 flex w-full max-w-[720px] items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px]">
            <span className="flex-1">
              {note.conflict.kind === "changed"
                ? "This note was changed by another app while you had unsaved edits."
                : "This note was moved or deleted outside Notem."}
            </span>
            {note.conflict.kind === "changed" ? (
              <>
                <button onClick={note.takeDiskVersion} className="rounded-md px-2 py-1 hover:bg-black/[.06] dark:hover:bg-white/[.08]">
                  Load theirs
                </button>
                <button onClick={note.keepMine} className="rounded-md bg-amber-600 px-2 py-1 text-white">
                  Keep mine
                </button>
              </>
            ) : (
              <>
                <button onClick={() => note.open(null)} className="rounded-md px-2 py-1 hover:bg-black/[.06] dark:hover:bg-white/[.08]">
                  Close
                </button>
                <button onClick={note.keepMine} className="rounded-md bg-amber-600 px-2 py-1 text-white">
                  Save it again
                </button>
              </>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {note.path ? (
            sourceMode ? (
              <div className="mx-auto h-full max-w-[720px] px-12 pb-8">
                <PlainEditor key={note.version} path={note.path} value={note.content} onChange={note.change} />
              </div>
            ) : (
              <div className="mx-auto max-w-[720px] px-12 pt-6">
                <NoteEditor
                  key={`${note.path}:${note.version}`}
                  path={note.path}
                  value={note.content}
                  onChange={note.change}
                  notes={noteRefs}
                  linkExists={linkExists}
                  openLink={openLink}
                  openHref={openHref}
                  jumpTo={jump}
                />
              </div>
            )
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-neutral-400">Select a note or press ⌘N</div>
          )}
        </div>
      </main>
      {panel === "settings" && (
        <Settings
          theme={theme}
          setTheme={setTheme}
          folder={root}
          onChangeFolder={() => {
            setPanel(null);
            pickFolder();
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "quick-open" && (
        <QuickOpen
          notes={notes}
          root={root}
          onOpen={(p) => {
            setPanel(null);
            openNote(p);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "search" && (
        <SearchPanel
          root={root}
          onOpen={(p, j) => {
            setPanel(null);
            setSourceMode(false);
            openNote(p, j);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {importState && <ImportDialog state={importState} onClose={() => setImportState(null)} />}
    </div>
  );
}

function StatusDot({ status }: { status: SaveStatus }) {
  if (typeof status === "object")
    return (
      <span className="truncate text-red-500" title={status.error}>
        Save failed — {status.error}
      </span>
    );
  return <span className="shrink-0 text-neutral-400">{status === "saved" ? "" : "Saving…"}</span>;
}

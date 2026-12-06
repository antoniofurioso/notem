import { useCallback, useEffect, useState } from "react";
import { open as openDialog, message } from "@tauri-apps/plugin-dialog";
import { Settings as SettingsIcon, Code2 } from "lucide-react";
import { Sidebar, SidebarActions } from "./sidebar/Sidebar";
import { PlainEditor } from "./editor/PlainEditor";
import { NoteEditor } from "./editor/NoteEditor";
import { Settings } from "./components/Settings";
import { Theme, applyTheme, loadTheme, saveTheme, store } from "./lib/settings";
import { useNote, SaveStatus } from "./editor/useNote";
import { api, TreeNode, isWithin, noteTitle, parentDir } from "./lib/api";


const showError = (e: unknown) => message(String(e), { title: "Notem", kind: "error" });

export default function App() {
  const [root, setRoot] = useState<string | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [booting, setBooting] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const note = useNote();
  const [theme, setThemeState] = useState<Theme>("system");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sourceMode, setSourceMode] = useState(false);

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

  // Cheap stand-in for the file watcher (milestone 6): refresh on focus.
  useEffect(() => {
    if (!root) return;
    const f = () => refresh();
    window.addEventListener("focus", f);
    return () => window.removeEventListener("focus", f);
  }, [root, refresh]);

  const openNote = useCallback((p: string) => note.open(p).catch(showError), [note.open]);

  const actions: SidebarActions = {
    open: openNote,
    newNote: async (dir) => {
      try {
        const p = await api.createNote(dir);
        await refresh();
        await note.open(p);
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

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        setSourceMode((v) => !v);
      } else if (e.key === "\\") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (e.key.toLowerCase() === "n" && root) {
        e.preventDefault();
        actions.newNote(note.path ? parentDir(note.path) : root);
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        pickFolder();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        note.flush();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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

  return (
    <div className="flex h-full bg-white text-neutral-800 dark:bg-neutral-900 dark:text-neutral-100">
      {sidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r border-black/[.06] bg-neutral-50 dark:border-white/[.06] dark:bg-neutral-950/40">
          <div data-tauri-drag-region className="h-12 shrink-0" />
          <div className="min-h-0 flex-1">
            <Sidebar
              tree={tree}
              activePath={note.path}
              renaming={renaming}
              setRenaming={setRenaming}
              actions={actions}
            />
          </div>
        </aside>
      )}
      <main className="flex min-w-0 flex-1 flex-col">
        <header
          data-tauri-drag-region
          className={`flex h-12 shrink-0 items-center justify-between gap-3 pr-4 text-[13px] text-neutral-500 ${
            sidebarOpen ? "pl-4" : "pl-24"
          }`}
        >
          <span data-tauri-drag-region className="truncate">
            {note.path ? noteTitle(note.path) : ""}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <StatusDot status={note.status} />
            {note.path && (
              <button
                title="Markdown source (⌘⇧M)"
                onClick={() => setSourceMode((v) => !v)}
                className={`rounded-md p-1.5 hover:bg-black/[.05] dark:hover:bg-white/[.08] ${sourceMode ? "text-blue-500" : ""}`}
              >
                <Code2 size={16} strokeWidth={1.75} />
              </button>
            )}
            <button
              title="Settings (⌘,)"
              onClick={() => setSettingsOpen(true)}
              className="rounded-md p-1.5 hover:bg-black/[.05] dark:hover:bg-white/[.08]"
            >
              <SettingsIcon size={16} strokeWidth={1.75} />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {note.path ? (
            sourceMode ? (
              <div className="mx-auto h-full max-w-[720px] px-12 pb-8">
                <PlainEditor path={note.path} value={note.content} onChange={note.change} />
              </div>
            ) : (
              <div className="mx-auto max-w-[720px] px-12 pt-6">
                <NoteEditor key={note.path} path={note.path} value={note.content} onChange={note.change} />
              </div>
            )
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-neutral-400">
              Select a note or press ⌘N
            </div>
          )}
        </div>
      </main>
      {settingsOpen && (
        <Settings
          theme={theme}
          setTheme={setTheme}
          folder={root}
          onChangeFolder={() => {
            setSettingsOpen(false);
            pickFolder();
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, message } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Editor } from "@tiptap/react";
import { Settings as SettingsIcon, Code2, Search, Columns2, TableOfContents, MoveHorizontal } from "lucide-react";
import { Sidebar, SidebarActions } from "./sidebar/Sidebar";
import { Settings } from "./components/Settings";
import { ImportDialog, ImportState } from "./components/ImportDialog";
import { CHECK_UPDATES_EVENT, UpdateBanner } from "./components/UpdateBanner";
import { QuickOpen } from "./search/QuickOpen";
import { Jump, SearchPanel } from "./search/SearchPanel";
import { Theme, applyTheme, loadTheme, saveTheme, store } from "./lib/settings";
import { SaveStatus, VAULT_CHANGED_EVENT, flushAllNotes } from "./editor/useNote";
import { resolveFileLink, resolveHref, resolveWikilink } from "./editor/obsidian";
import { RELOCATED_EVENT } from "./editor/NoteContext";
import { api, TreeNode, baseName, fileKind, flattenFiles, flattenNotes, noteTitle, notesOnly, parentDir } from "./lib/api";
import { FileViewer } from "./workspace/FileViewer";
import { convertFileSrc } from "@tauri-apps/api/core";
import * as L from "./workspace/layout";
import { NotePane, LinkHandlers } from "./workspace/NotePane";
import { TabBar } from "./workspace/TabBar";
import { Outline } from "./workspace/Outline";
import { ManageWorkspaces, WorkspaceMenu, WorkspacePalette } from "./workspace/WorkspaceSwitcher";
import { Workspace, addWorkspace, listWorkspaces, removeWorkspace, renameWorkspace } from "./lib/workspaces";

const showError = (e: unknown) => message(String(e), { title: "Notem", kind: "error" });

type Panel = null | "settings" | "quick-open" | "search" | "workspaces" | "manage-workspaces";

export default function App() {
  const [root, setRoot] = useState<string | null>(null);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [booting, setBooting] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [theme, setThemeState] = useState<Theme>("system");
  const [panel, setPanel] = useState<Panel>(null);
  const [importState, setImportState] = useState<ImportState | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);

  // Workspace: panes of tabs
  const [layout, setLayout] = useState<L.Layout>(L.emptyLayout);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [editors, setEditors] = useState<Record<string, Editor | null>>({});
  const [statuses, setStatuses] = useState<Record<string, SaveStatus>>({});
  const [sourcePanes, setSourcePanes] = useState<Set<string>>(new Set());
  // Notes shown full width (Notion's "Full width"); app setting, the file is untouched.
  const [wideNotes, setWideNotes] = useState<Set<string>>(new Set());
  useEffect(() => {
    store()
      .then((s) => s.get<string[]>("wideNotes"))
      .then((v) => v && setWideNotes(new Set(v)))
      .catch(() => {});
  }, []);
  const toggleWide = (p: string | null) =>
    p &&
    setWideNotes((prev) => {
      const n = new Set(prev);
      n.has(p) ? n.delete(p) : n.add(p);
      store()
        .then((s) => s.set("wideNotes", [...n]))
        .catch(() => {});
      return n;
    });
  const [jump, setJump] = useState<{ pane: string; jump: Jump } | null>(null);

  const focusedPane = layout.panes[layout.focused];
  const currentPath = L.activePath(layout);

  useEffect(() => {
    applyTheme("system");
    loadTheme().then((t) => {
      setThemeState(t);
      applyTheme(t);
    });
    store()
      .then((s) => s.get<boolean>("outlineOpen"))
      .then((v) => setOutlineOpen(!!v));
  }, []);

  const setTheme = (t: Theme) => {
    setThemeState(t);
    applyTheme(t);
    saveTheme(t);
  };

  const refresh = useCallback(async () => {
    try {
      const t = await api.listTree();
      setTree(t);
      return t;
    } catch (e) {
      console.error(e);
      return null;
    }
  }, []);

  const loadFolder = useCallback(
    async (path: string) => {
      await flushAllNotes();
      setLayout(L.emptyLayout());
      const canonical = await api.openFolder(path);
      setRoot(canonical);
      setWorkspaces(await addWorkspace(canonical));
      const t = await refresh();
      const s = await store();
      await s.set("lastFolder", canonical);
      const exists = new Set(flattenFiles(t));
      const saved = (await s.get<Record<string, unknown>>("layouts"))?.[canonical];
      let l = L.restore(saved, (p) => exists.has(p));
      if (!saved) {
        const lastNote = (await s.get<Record<string, string>>("lastNote"))?.[canonical]; // pre-tabs setting
        if (lastNote && exists.has(lastNote)) l = L.openPath(l, lastNote);
      }
      setLayout(l);
    },
    [refresh],
  );

  /** Add a folder as a workspace and switch to it. */
  const pickFolder = useCallback(async () => {
    const picked = await openDialog({ directory: true, multiple: false, title: "Add workspace (choose a folder)" });
    if (typeof picked === "string") await loadFolder(picked).catch(showError);
  }, [loadFolder]);

  const switchWorkspace = useCallback(
    async (path: string) => {
      setPanel(null);
      try {
        await loadFolder(path);
      } catch (e) {
        showError(`Couldn't open "${path}". The folder may have been moved or deleted.\n\n${e}`);
      }
    },
    [loadFolder],
  );

  // Reopen last folder on launch.
  useEffect(() => {
    (async () => {
      setWorkspaces(await listWorkspaces());
      const last = await (await store()).get<string>("lastFolder");
      if (last) await loadFolder(last).catch(() => {});
      setBooting(false);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember open tabs per folder.
  useEffect(() => {
    if (!root) return;
    const t = window.setTimeout(async () => {
      const s = await store();
      const m = (await s.get<Record<string, unknown>>("layouts")) ?? {};
      m[root] = L.serialize(layout);
      await s.set("layouts", m);
    }, 300);
    return () => window.clearTimeout(t);
  }, [root, layout]);

  // Save everything before the window closes.
  useEffect(() => {
    const un = getCurrentWindow().onCloseRequested(() => flushAllNotes());
    return () => {
      un.then((f) => f());
    };
  }, []);

  // A database view renamed a row note: keep open tabs pointing at it.
  useEffect(() => {
    const on = (e: Event) => {
      const { from, to } = (e as CustomEvent<{ from: string; to: string }>).detail;
      setLayout((l) => L.relocate(l, from, to));
      refresh();
    };
    window.addEventListener(RELOCATED_EVENT, on);
    return () => window.removeEventListener(RELOCATED_EVENT, on);
  }, [refresh]);

  // File watcher → open notes (via a window event) + sidebar tree.
  useEffect(() => {
    let timer: number | undefined;
    const un = listen<string[]>("vault-changed", (e) => {
      window.dispatchEvent(new CustomEvent(VAULT_CHANGED_EVENT, { detail: e.payload }));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => refresh(), 100);
    });
    return () => {
      un.then((f) => f());
    };
  }, [refresh]);

  const notes = useMemo(() => flattenNotes(tree), [tree]);
  const files = useMemo(() => flattenFiles(tree), [tree]);
  const [showAttachments, setShowAttachments] = useState(true);
  useEffect(() => {
    store()
      .then((s) => s.get<boolean>("showAttachments"))
      .then((v) => setShowAttachments(v !== false));
  }, []);
  const sidebarTree = useMemo(() => (tree && !showAttachments ? notesOnly(tree) : tree), [tree, showAttachments]);
  const noteRefs = useMemo(() => {
    const count = new Map<string, number>();
    notes.forEach((p) => count.set(noteTitle(p).toLowerCase(), (count.get(noteTitle(p).toLowerCase()) ?? 0) + 1));
    return notes.map((p) => {
      const title = noteTitle(p);
      const rel = root ? p.slice(root.length + 1).replace(/\.md$/i, "") : title;
      return { title, rel: count.get(title.toLowerCase()) === 1 ? title : rel }; // shortest unique link text
    });
  }, [notes, root]);

  const open = useCallback((p: string, mode: L.OpenMode = "replace") => {
    setJump(null);
    setLayout((l) => L.openPath(l, p, mode));
  }, []);

  const links: LinkHandlers = useMemo(
    () => ({
      notes: noteRefs,
      linkExists: (target, from) =>
        !!root && (resolveWikilink(target, notes, from, root) !== null || resolveFileLink(target, files, from, root) !== null),
      openLink: async (target, from, newTab) => {
        if (!root) return;
        const hit = resolveWikilink(target, notes, from, root) ?? resolveFileLink(target, files, from, root);
        if (hit) return fileKind(hit) ? open(hit, newTab ? "tab" : "replace") : void api.openWithDefaultApp(hit).catch(showError);
        if (/\.[a-z0-9]+$/i.test(target) && !/\.md$/i.test(target)) return showError(`"${target}" isn't in this folder.`);
        try {
          // missing note: create it (like Obsidian), next to the current note
          const p = await api.createNote(parentDir(from), baseName(target.replace(/\.md$/i, "")) || "Untitled");
          await refresh();
          open(p, newTab ? "tab" : "replace");
        } catch (e) {
          showError(e);
        }
      },
      openHref: (href, from, newTab) => {
        if (!root) return;
        const t = resolveHref(href, from, root, notes);
        if (!t) return;
        if (t.kind === "web") openUrl(t.url).catch(showError);
        else if (t.kind === "note") open(t.path, newTab ? "tab" : "replace");
        else if (fileKind(t.path)) open(t.path, newTab ? "tab" : "replace"); // image / PDF viewer
        else api.openWithDefaultApp(t.path).catch(() => showError(`"${t.path.slice(root.length + 1)}" isn't in this folder.`));
      },
      root,
      paths: notes,
      openPath: (p, newTab) => open(p, newTab ? "tab" : "replace"),
      openUrl: (u) => void openUrl(u).catch(showError),
      embedSrc: (target, from) => {
        const p = root ? resolveFileLink(target, files, from, root) : null;
        if (!p || fileKind(p) !== "image") return null;
        try {
          return convertFileSrc(p);
        } catch {
          return null;
        }
      },
    }),
    [noteRefs, notes, files, root, open, refresh],
  );

  const actions: SidebarActions = {
    open: (p, mode) => open(p, mode),
    newNote: async (dir) => {
      try {
        const p = await api.createNote(dir);
        await refresh();
        open(p, currentPath ? "tab" : "replace");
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
        await flushAllNotes();
        const to = await api.rename(path, newName);
        setLayout((l) => L.relocate(l, path, to));
      } catch (e) {
        showError(e);
      }
      refresh();
    },
    move: async (path, destDir) => {
      try {
        await flushAllNotes();
        const to = await api.movePath(path, destDir);
        setLayout((l) => L.relocate(l, path, to));
      } catch (e) {
        showError(e);
      }
      refresh();
    },
    trash: async (path) => {
      try {
        await flushAllNotes();
        await api.trash(path);
        setLayout((l) => L.removeWithin(l, path));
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
    const un = await listen<{ done: number; total: number }>("import-progress", (e) => setImportState({ phase: "running", ...e.payload }));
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

  const toggleOutline = () =>
    setOutlineOpen((v) => {
      store().then((s) => s.set("outlineOpen", !v));
      return !v;
    });

  const toggleSource = () =>
    setSourcePanes((s) => {
      const n = new Set(s);
      const id = layoutRef.current.panes[layoutRef.current.focused]?.id;
      if (!id) return s;
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /** Menu bar items and keyboard shortcuts both land here. */
  const runCommand = (id: string) => {
    const l = layoutRef.current;
    switch (id) {
      case "settings":
        return setPanel((p) => (p === "settings" ? null : "settings"));
      case "quick-open":
        return root && setPanel((p) => (p === "quick-open" ? null : "quick-open"));
      case "search":
        return root && setPanel((p) => (p === "search" ? null : "search"));
      case "source-mode":
        return toggleSource();
      case "toggle-sidebar":
        return setSidebarOpen((v) => !v);
      case "toggle-outline":
        return toggleOutline();
      case "toggle-full-width":
        return toggleWide(currentPath);
      case "new-note":
        return root && actions.newNote(currentPath ? parentDir(currentPath) : root);
      case "new-tab":
        return setLayout(L.newTab);
      case "close-tab":
        return l.panes[l.focused] && setLayout(L.closeTab(l, l.focused, l.panes[l.focused].active));
      case "next-tab":
        return setLayout((x) => L.cycleTab(x, 1));
      case "prev-tab":
        return setLayout((x) => L.cycleTab(x, -1));
      case "split-right":
        return setLayout(L.splitRight);
      case "open-folder":
        return pickFolder();
      case "switch-workspace":
        return setPanel((p) => (p === "workspaces" ? null : "workspaces"));
      case "import-notion":
        return importNotion();
      case "check-updates":
        return window.dispatchEvent(new Event(CHECK_UPDATES_EVENT));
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

  // Keyboard fallback (the native menu normally handles these accelerators first) + ⌘1…9.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        return runRef.current(e.shiftKey ? "prev-tab" : "next-tab");
      }
      if (!e.metaKey) return;
      const k = e.key.toLowerCase();
      if (/^[1-9]$/.test(e.key) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        const l = layoutRef.current;
        const n = l.panes[l.focused]?.tabs.length ?? 0;
        return setLayout(L.activateTab(l, l.focused, e.key === "9" ? n - 1 : Number(e.key) - 1));
      }
      const id =
        k === "," ? "settings"
        : k === "p" && !e.shiftKey ? "quick-open"
        : k === "f" && e.shiftKey ? "search"
        : k === "m" && e.shiftKey ? "source-mode"
        : e.code === "KeyO" && e.altKey ? "switch-workspace"
        : k === "o" && e.shiftKey ? "toggle-outline"
        : k === "l" && e.shiftKey ? "toggle-full-width"
        : e.key === "\\" && e.altKey ? "split-right"
        : e.key === "\\" ? "toggle-sidebar"
        : k === "n" && !e.shiftKey ? "new-note"
        : k === "t" && !e.shiftKey ? "new-tab"
        : k === "w" && !e.shiftKey ? "close-tab"
        : k === "o" ? "open-folder"
        : e.key === "}" || (e.key === "]" && e.shiftKey) ? "next-tab"
        : e.key === "{" || (e.key === "[" && e.shiftKey) ? "prev-tab"
        : null;
      if (id) {
        e.preventDefault();
        runRef.current(id);
      } else if (k === "s") {
        e.preventDefault();
        flushAllNotes();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onEditorFor = useMemo(() => {
    const cache: Record<string, (e: Editor | null) => void> = {};
    return (paneId: string) =>
      (cache[paneId] ??= (e) => setEditors((m) => (m[paneId] === e ? m : { ...m, [paneId]: e })));
  }, []);
  const onStatusFor = useMemo(() => {
    const cache: Record<string, (s: SaveStatus) => void> = {};
    return (paneId: string) => (cache[paneId] ??= (s) => setStatuses((m) => (m[paneId] === s ? m : { ...m, [paneId]: s })));
  }, []);

  if (booting) return <div className="h-full bg-white dark:bg-neutral-900" />;

  if (!root || !tree) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 bg-white text-neutral-800 dark:bg-neutral-900 dark:text-neutral-100">
        <div data-tauri-drag-region className="fixed inset-x-0 top-0 h-12" />
        <h1 className="text-2xl font-semibold tracking-tight">Notem</h1>
        <p className="text-sm text-neutral-500">Your notes are plain Markdown files in a folder you choose.</p>
        {workspaces.length > 0 && (
          <div className="w-72 rounded-lg border border-black/10 p-1 dark:border-white/10">
            {workspaces.map((w) => (
              <button
                key={w.path}
                onClick={() => switchWorkspace(w.path)}
                title={w.path}
                className="block w-full truncate rounded-md px-3 py-1.5 text-left text-[13px] hover:bg-black/[.05] dark:hover:bg-white/[.07]"
              >
                {w.name}
              </button>
            ))}
          </div>
        )}
        <button
          onClick={pickFolder}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
        >
          {workspaces.length ? "Add workspace…" : "Open folder…"}
        </button>
      </div>
    );
  }

  const iconBtn = (on = false) =>
    `rounded-md p-1.5 hover:bg-black/[.05] dark:hover:bg-white/[.08] ${on ? "text-blue-500" : ""}`;
  const focusedStatus = focusedPane ? statuses[focusedPane.id] : undefined;
  const toolbar = (
    <>
      {typeof focusedStatus === "object" && (
        <span className="max-w-[200px] truncate text-[12px] text-red-500" title={focusedStatus.error}>
          Save failed — {focusedStatus.error}
        </span>
      )}
      <button title="Search in all notes (⌘⇧F)" onClick={() => setPanel("search")} className={iconBtn()}>
        <Search size={16} strokeWidth={1.75} />
      </button>
      <button title="Split right (⌘⌥\)" onClick={() => runCommand("split-right")} className={iconBtn(layout.panes.length > 1)}>
        <Columns2 size={16} strokeWidth={1.75} />
      </button>
      <button title="Markdown source (⌘⇧M)" onClick={toggleSource} className={iconBtn(!!focusedPane && sourcePanes.has(focusedPane.id))}>
        <Code2 size={16} strokeWidth={1.75} />
      </button>
      <button
        title="Full width (⌘⇧L)"
        onClick={() => toggleWide(currentPath)}
        className={iconBtn(!!currentPath && wideNotes.has(currentPath))}
      >
        <MoveHorizontal size={16} strokeWidth={1.75} />
      </button>
      <button title="Outline (⌘⇧O)" onClick={toggleOutline} className={iconBtn(outlineOpen)}>
        <TableOfContents size={16} strokeWidth={1.75} />
      </button>
      <button title="Settings (⌘,)" onClick={() => setPanel("settings")} className={iconBtn()}>
        <SettingsIcon size={16} strokeWidth={1.75} />
      </button>
    </>
  );

  return (
    <div className="flex h-full bg-neutral-100 text-neutral-800 dark:bg-neutral-950 dark:text-neutral-100">
      {sidebarOpen && (
        <aside className="flex w-64 shrink-0 flex-col border-r border-black/[.06] bg-neutral-50 dark:border-white/[.06] dark:bg-neutral-950">
          <div data-tauri-drag-region className="h-11 shrink-0" />
          <WorkspaceMenu
            current={root}
            workspaces={workspaces}
            onSwitch={switchWorkspace}
            onAdd={pickFolder}
            onManage={() => setPanel("manage-workspaces")}
          />
          <button
            onClick={() => setPanel("quick-open")}
            className="mx-3 mb-2 flex items-center gap-2 rounded-md border border-black/[.06] bg-white px-2.5 py-1.5 text-left text-[13px] text-neutral-400 hover:text-neutral-600 dark:border-white/[.06] dark:bg-white/[.04] dark:hover:text-neutral-300"
          >
            <Search size={14} />
            <span className="flex-1">Search notes</span>
            <span className="text-[11px]">⌘P</span>
          </button>
          <div className="min-h-0 flex-1">
            <Sidebar tree={sidebarTree ?? tree} activePath={currentPath} renaming={renaming} setRenaming={setRenaming} actions={actions} />
          </div>
        </aside>
      )}

      {layout.panes.map((pane, pi) => {
        const path = pane.tabs[pane.active] || null;
        const isFocused = pi === layout.focused;
        const last = pi === layout.panes.length - 1;
        const st = statuses[pane.id];
        return (
          <section
            key={pane.id}
            onMouseDownCapture={() => layout.focused !== pi && setLayout((l) => L.focusPane(l, pi))}
            className={`flex min-w-0 flex-1 flex-col ${pi > 0 ? "border-l border-black/[.08] dark:border-white/[.08]" : ""}`}
          >
            <TabBar
              pane={pane}
              focused={isFocused}
              dirty={st === "dirty" || st === "saving"}
              leftInset={!sidebarOpen && pi === 0}
              onActivate={(t) => setLayout((l) => L.activateTab(l, pi, t))}
              onClose={(t) => setLayout((l) => L.closeTab(l, pi, t))}
              onNewTab={() => setLayout((l) => L.newTab(L.focusPane(l, pi)))}
              right={last ? toolbar : undefined}
            />
            <div data-pane-scroll className="min-h-0 flex-1 overflow-y-auto bg-white dark:bg-neutral-900">
              {path && fileKind(path) !== "note" ? (
                <FileViewer key={path} path={path} />
              ) : path ? (
                <NotePane
                  key={path}
                  path={path}
                  sourceMode={sourcePanes.has(pane.id)}
                  jump={jump && jump.pane === pane.id ? jump.jump : null}
                  links={links}
                  onEditor={onEditorFor(pane.id)}
                  onStatus={onStatusFor(pane.id)}
                  wide={wideNotes.has(path)}
                  onToggleWide={() => toggleWide(path)}
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-neutral-400">
                  <button onClick={() => setPanel("quick-open")} className="hover:text-neutral-600 dark:hover:text-neutral-300">
                    Open a note <span className="text-[12px]">⌘P</span>
                  </button>
                  <button onClick={() => runCommand("new-note")} className="hover:text-neutral-600 dark:hover:text-neutral-300">
                    Create a note <span className="text-[12px]">⌘N</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        );
      })}

      {outlineOpen && (
        <aside className="flex w-56 shrink-0 flex-col border-l border-black/[.06] bg-neutral-50 dark:border-white/[.06] dark:bg-neutral-950">
          <div data-tauri-drag-region className="h-11 shrink-0" />
          <div className="min-h-0 flex-1">
            <Outline editor={focusedPane && currentPath && !sourcePanes.has(focusedPane.id) ? editors[focusedPane.id] ?? null : null} />
          </div>
        </aside>
      )}

      {panel === "settings" && (
        <Settings
          theme={theme}
          setTheme={setTheme}
          showAttachments={showAttachments}
          setShowAttachments={(v) => {
            setShowAttachments(v);
            store().then((s) => s.set("showAttachments", v));
          }}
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
          notes={files}
          root={root}
          onOpen={(p) => {
            setPanel(null);
            open(p);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "search" && (
        <SearchPanel
          root={root}
          onOpen={(p, j) => {
            setPanel(null);
            const l = L.openPath(layoutRef.current, p);
            const paneId = l.panes[l.focused].id;
            setSourcePanes((s) => {
              const n = new Set(s);
              n.delete(paneId);
              return n;
            });
            setJump({ pane: paneId, jump: j });
            setLayout(l);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "workspaces" && (
        <WorkspacePalette current={root} workspaces={workspaces} onSwitch={switchWorkspace} onClose={() => setPanel(null)} />
      )}
      {panel === "manage-workspaces" && (
        <ManageWorkspaces
          current={root}
          workspaces={workspaces}
          onRename={async (p, n) => setWorkspaces(await renameWorkspace(p, n))}
          onRemove={async (p) => setWorkspaces(await removeWorkspace(p))}
          onClose={() => setPanel(null)}
        />
      )}
      <UpdateBanner />
      {importState && <ImportDialog state={importState} onClose={() => setImportState(null)} />}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ask, message } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  Columns3,
  Database,
  EyeOff,
  Hash,
  LayoutGrid,
  Link2,
  List,
  Mail,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Table2,
  Tag,
  Type,
  WrapText,
  X,
  type LucideIcon,
} from "lucide-react";
import { api, noteTitle, parentDir } from "../lib/api";
import { PropValue, propsFromYaml, renameProp, setProp } from "../lib/frontmatter";
import { flushAllNotes, VAULT_CHANGED_EVENT } from "../editor/useNote";
import { RELOCATED_EVENT, useNoteCtx } from "../editor/NoteContext";
import { ContextMenu, MenuItem } from "../components/ContextMenu";
import { CellEditor, Chip, Floating, ValueView } from "./cells";
import * as M from "./model";

const TYPE_ICON: Record<M.PropType, LucideIcon> = {
  text: Type,
  number: Hash,
  select: ChevronDown,
  multi_select: List,
  date: CalendarDays,
  checkbox: CheckSquare,
  url: Link2,
  email: Mail,
  relation: Tag,
};
const VIEWS: { id: M.ViewKind; label: string; icon: LucideIcon }[] = [
  { id: "table", label: "Table", icon: Table2 },
  { id: "gallery", label: "Gallery", icon: LayoutGrid },
  { id: "board", label: "Board", icon: Columns3 },
];
const TITLE_W = 260;
const COL_W = 180;

const showError = (e: unknown) => message(String(e), { title: "Notem", kind: "error" });

/** Resolve the block's `source` folder against the note's folder. */
function resolveDir(notePath: string, source: string | undefined): string {
  const base = parentDir(notePath);
  if (!source) return base;
  const parts: string[] = [];
  for (const seg of (source.startsWith("/") ? source : `${base}/${source}`).split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return "/" + parts.join("/");
}

export function DatabaseView({ configText, onConfigText }: { configText: string; onConfigText: (t: string) => void }) {
  const ctx = useNoteCtx();
  const { config, error: configError } = useMemo(() => M.parseConfig(configText), [configText]);
  const setConfig = useCallback((c: M.DbConfig) => onConfigText(M.serializeConfig(c)), [onConfigText]);
  const dir = ctx ? resolveDir(ctx.path, config.source) : "";

  const [rows, setRows] = useState<M.DbRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [editTitle, setEditTitle] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!dir) return;
    try {
      const list = await api.listRows(dir);
      setRows(
        list
          // the note holding this block lives in the folder too sometimes: not a row
          .filter((r) => r.path !== ctx?.path)
          .map((r) => ({
            path: r.path,
            title: noteTitle(r.path),
            props: propsFromYaml(r.frontmatter),
            image: r.image ? (/^https?:/.test(r.image) ? r.image : safeAsset(r.image)) : null,
            modified: r.modified,
          })),
      );
      setLoadError(null);
    } catch (e) {
      setRows([]);
      setLoadError(String(e));
    }
  }, [dir, ctx?.path]);

  useEffect(() => {
    load();
  }, [load]);

  // reload when files in the folder change (other apps, other panes, our own writes)
  useEffect(() => {
    let t: number | undefined;
    const on = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (paths.some((p) => p === dir || p.startsWith(dir + "/") || dir.startsWith(p + "/"))) {
        window.clearTimeout(t);
        t = window.setTimeout(load, 150);
      }
    };
    window.addEventListener(VAULT_CHANGED_EVENT, on);
    return () => {
      window.removeEventListener(VAULT_CHANGED_EVENT, on);
      window.clearTimeout(t);
    };
  }, [dir, load]);

  const columns = useMemo(() => M.columnsOf(config, rows), [config, rows]);
  const visible = useMemo(() => columns.filter((c) => !(config.hidden ?? []).includes(c)), [columns, config.hidden]);
  const types = useMemo(() => Object.fromEntries(columns.map((c) => [c, M.typeOf(config, rows, c)])) as Record<string, M.PropType>, [columns, config, rows]);
  const shown = useMemo(() => M.sortRows(M.filterRows(rows, q), config, rows), [rows, q, config]);

  const titleToPath = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of ctx?.paths ?? []) {
      const t = noteTitle(p).toLowerCase();
      if (!m.has(t) || p.startsWith(dir + "/")) m.set(t, p);
    }
    return m;
  }, [ctx?.paths, dir]);
  const resolveTitle = useCallback((name: string) => titleToPath.get(name.trim().toLowerCase()) ?? null, [titleToPath]);

  // ---------- writes ----------

  const setValue = async (row: M.DbRow, key: string, value: PropValue | undefined) => {
    setRows((rs) => rs.map((r) => (r.path === row.path ? { ...r, props: withProp(r.props, key, value) } : r)));
    try {
      await flushAllNotes(); // save the note if it's open in a pane
      const text = await api.readNote(row.path);
      const next = setProp(text, key, value);
      if (next !== text) await api.writeNote(row.path, next);
    } catch (e) {
      showError(e);
      load();
    }
  };

  const renameRow = async (row: M.DbRow, title: string) => {
    const t = title.trim();
    if (!t || t === row.title) return;
    try {
      await flushAllNotes();
      const to = await api.rename(row.path, t);
      window.dispatchEvent(new CustomEvent(RELOCATED_EVENT, { detail: { from: row.path, to } }));
      load();
    } catch (e) {
      showError(e);
    }
  };

  const newRow = async (preset?: { key: string; value: string | undefined }) => {
    try {
      const p = await api.createNote(dir, "Untitled");
      if (preset?.value !== undefined) await api.writeNote(p, setProp("", preset.key, preset.value));
      await load();
      setEditTitle(p);
    } catch (e) {
      showError(e);
    }
  };

  const deleteRow = async (row: M.DbRow) => {
    try {
      await flushAllNotes();
      await api.trash(row.path);
      load();
    } catch (e) {
      showError(e);
    }
  };

  const updateConfig = (patch: Partial<M.DbConfig>) => setConfig({ ...config, ...patch });

  const deleteProperty = async (key: string) => {
    const affected = rows.filter((r) => key in r.props);
    const ok = await ask(
      `Delete the property "${key}"? It will be removed from ${affected.length} note${affected.length === 1 ? "" : "s"} in this database.`,
      { title: "Delete property", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" },
    );
    if (!ok) return;
    await flushAllNotes();
    for (const r of affected) {
      try {
        const text = await api.readNote(r.path);
        await api.writeNote(r.path, setProp(text, key, undefined));
      } catch (e) {
        showError(e);
      }
    }
    const drop = <T,>(o: Record<string, T> | undefined) => (o ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)) : o);
    setConfig({
      ...config,
      columns: (config.columns ?? columns).filter((c) => c !== key),
      hidden: config.hidden?.filter((c) => c !== key),
      types: drop(config.types),
      widths: drop(config.widths),
      sort: config.sort?.by === key ? undefined : config.sort,
      groupBy: config.groupBy === key ? undefined : config.groupBy,
    });
    load();
  };

  const renameProperty = async (from: string, to: string) => {
    to = to.trim();
    if (!to || to === from || columns.includes(to)) return;
    await flushAllNotes();
    for (const r of rows.filter((r) => from in r.props)) {
      try {
        const text = await api.readNote(r.path);
        await api.writeNote(r.path, renameProp(text, from, to));
      } catch (e) {
        showError(e);
      }
    }
    const ren = <T,>(o: Record<string, T> | undefined) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v])) : o);
    setConfig({
      ...config,
      columns: (config.columns ?? columns).map((c) => (c === from ? to : c)),
      hidden: config.hidden?.map((c) => (c === from ? to : c)),
      types: ren(config.types),
      widths: ren(config.widths),
      sort: config.sort?.by === from ? { ...config.sort, by: to } : config.sort,
      groupBy: config.groupBy === from ? to : config.groupBy,
    });
    load();
  };

  const addProperty = (name: string, type: M.PropType) => {
    name = name.trim();
    if (!name || columns.includes(name) || name === (config.title ?? "Name")) return;
    setConfig({ ...config, columns: [...(config.columns ?? columns), name], types: { ...(config.types ?? {}), [name]: type } });
  };

  if (!ctx) return null;
  const view = config.view ?? "table";
  const common = { rows: shown, all: rows, config, visible, types, resolveTitle, ctx, setValue, renameRow, newRow, deleteRow, editTitle, setEditTitle };

  return (
    <div className="select-none text-[14px]">
      {/* header */}
      <div className="mb-1.5 flex items-center gap-1 border-b border-black/[.07] pb-1.5 dark:border-white/[.08]">
        <span className="mr-1 flex min-w-0 items-center gap-1.5 font-semibold" title={dir}>
          <Database size={15} className="shrink-0 text-neutral-400" />
          <span className="truncate">{config.source ? config.source.split("/").filter(Boolean).pop() : noteTitle(ctx.path)}</span>
        </span>
        {VIEWS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => updateConfig({ view: id })}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[13px] ${view === id ? "bg-black/[.06] font-medium dark:bg-white/[.08]" : "text-neutral-500 hover:bg-black/[.04] dark:hover:bg-white/[.05]"}`}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
        <div className="flex-1" />
        {config.sort && (
          <button
            onClick={() => updateConfig({ sort: undefined })}
            title="Clear sort"
            className="flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[12px] text-blue-600 dark:text-blue-400"
          >
            {config.sort.desc ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
            {config.sort.by}
            <X size={11} />
          </button>
        )}
        {searching ? (
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setSearching(false)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                setQ("");
                setSearching(false);
              }
            }}
            placeholder="Search…"
            className="w-40 rounded-md bg-black/[.04] px-2 py-1 text-[13px] outline-none dark:bg-white/[.06]"
          />
        ) : (
          <IconBtn title="Search" onClick={() => setSearching(true)} icon={Search} />
        )}
        <SettingsMenu config={config} columns={columns} types={types} update={updateConfig} />
        <button onClick={() => newRow()} className="ml-1 flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1 text-[13px] font-medium text-white hover:bg-blue-700">
          <Plus size={14} /> New
        </button>
      </div>

      {configError && <div className="mb-2 text-[12px] text-red-500">Couldn't read this database's settings: {configError}</div>}
      {loadError ? (
        <div className="py-6 text-center text-[13px] text-neutral-400">
          Folder not found: {config.source ?? "(this folder)"}. Change it in <MoreHorizontal size={12} className="inline" /> → Source folder.
        </div>
      ) : view === "table" ? (
        <TableView
          {...common}
          setConfig={setConfig}
          deleteProperty={deleteProperty}
          renameProperty={renameProperty}
          addProperty={addProperty}
        />
      ) : view === "gallery" ? (
        <GalleryView {...common} />
      ) : (
        <BoardView {...common} setConfig={setConfig} />
      )}
    </div>
  );
}

function safeAsset(p: string) {
  try {
    return convertFileSrc(p);
  } catch {
    return p;
  }
}

function withProp(props: M.DbRow["props"], key: string, value: PropValue | undefined) {
  const next = { ...props };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

function IconBtn({ title, onClick, icon: Icon, active }: { title: string; onClick: () => void; icon: LucideIcon; active?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`rounded-md p-1.5 hover:bg-black/[.05] dark:hover:bg-white/[.07] ${active ? "text-blue-500" : "text-neutral-500"}`}
    >
      <Icon size={15} />
    </button>
  );
}

// ---------- shared view props ----------

type ViewProps = {
  rows: M.DbRow[];
  all: M.DbRow[];
  config: M.DbConfig;
  visible: string[];
  types: Record<string, M.PropType>;
  resolveTitle: (name: string) => string | null;
  ctx: NonNullable<ReturnType<typeof useNoteCtx>>;
  setValue: (row: M.DbRow, key: string, v: PropValue | undefined) => void;
  renameRow: (row: M.DbRow, title: string) => void;
  newRow: (preset?: { key: string; value: string | undefined }) => void;
  deleteRow: (row: M.DbRow) => void;
  editTitle: string | null;
  setEditTitle: (p: string | null) => void;
};

function rowMenu(row: M.DbRow, p: ViewProps): MenuItem[] {
  return [
    { label: "Open", onSelect: () => p.ctx.open(row.path, false) },
    { label: "Open in new tab", onSelect: () => p.ctx.open(row.path, true) },
    { label: "Rename", onSelect: () => p.setEditTitle(row.path) },
    "separator",
    { label: "Move to Trash", danger: true, onSelect: () => p.deleteRow(row) },
  ];
}

function TitleEdit({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial === "Untitled" ? "" : initial);
  const done = useRef(false);
  const finish = (val: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(val);
  };
  return (
    <input
      autoFocus
      value={v}
      placeholder="Untitled"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(null);
      }}
      className="w-full bg-transparent font-medium outline-none"
    />
  );
}

// ---------- table ----------

function TableView(
  p: ViewProps & {
    setConfig: (c: M.DbConfig) => void;
    deleteProperty: (k: string) => void;
    renameProperty: (from: string, to: string) => void;
    addProperty: (name: string, type: M.PropType) => void;
  },
) {
  const { config, visible, types } = p;
  const [editing, setEditing] = useState<{ path: string; key: string; el: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const [renamingCol, setRenamingCol] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const addAnchor = useRef<HTMLDivElement>(null);
  const wrap = !!config.wrap;

  const saved = (k: string) => (k === M.TITLE ? M.titleKey(config) : k); // name used in the settings
  const width = (k: string) => liveWidths[k] ?? config.widths?.[saved(k)] ?? (k === M.TITLE ? TITLE_W : COL_W);
  const total = width(M.TITLE) + visible.reduce((s, k) => s + width(k), 0) + 40;

  const startResize = (key: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = width(key);
    let w = w0;
    const move = (ev: MouseEvent) => {
      w = Math.max(70, Math.round(w0 + ev.clientX - x0));
      setLiveWidths((m) => ({ ...m, [key]: w }));
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      p.setConfig({ ...config, widths: { ...(config.widths ?? {}), [saved(key)]: w } });
      setLiveWidths((m) => {
        const n = { ...m };
        delete n[key];
        return n;
      });
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const headerMenu = (key: string, e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const sortItems: MenuItem[] = [
      { label: "Sort ascending", onSelect: () => p.setConfig({ ...config, sort: { by: saved(key) } }) },
      { label: "Sort descending", onSelect: () => p.setConfig({ ...config, sort: { by: saved(key), desc: true } }) },
    ];
    const items: MenuItem[] =
      key === M.TITLE
        ? sortItems
        : [
            ...sortItems,
            "separator",
            ...M.PROP_TYPES.map((t) => ({
              label: `${types[key] === t.id ? "✓ " : "    "}${t.label}`,
              onSelect: () => p.setConfig({ ...config, types: { ...(config.types ?? {}), [key]: t.id } }),
            })),
            "separator",
            { label: "Rename property", onSelect: () => setRenamingCol(key) },
            { label: "Hide in this view", onSelect: () => p.setConfig({ ...config, hidden: [...(config.hidden ?? []), key] }) },
            { label: "Delete property…", danger: true, onSelect: () => p.deleteProperty(key) },
          ];
    setMenu({ x: r.left, y: r.bottom + 4, items });
  };

  const cell = "relative shrink-0 border-r border-black/[.07] px-2 py-1.5 dark:border-white/[.08]";

  return (
    <div className="overflow-x-auto pb-2">
      <div style={{ width: total, minWidth: "100%" }}>
        {/* header */}
        <div className="flex border-b border-black/[.09] text-[13px] text-neutral-500 dark:border-white/[.1]">
          {[M.TITLE, ...visible].map((key) => {
            const Icon = key === M.TITLE ? Type : TYPE_ICON[types[key]];
            return (
              <div key={key} style={{ width: width(key) }} className={`${cell} group flex items-center gap-1.5 hover:bg-black/[.03] dark:hover:bg-white/[.03]`}>
                {renamingCol === key ? (
                  <input
                    autoFocus
                    defaultValue={key}
                    onBlur={(e) => {
                      setRenamingCol(null);
                      p.renameProperty(key, e.target.value);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      if (e.key === "Escape") setRenamingCol(null);
                    }}
                    className="w-full bg-transparent text-neutral-800 outline-none dark:text-neutral-100"
                  />
                ) : (
                  <button onClick={(e) => headerMenu(key, e)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    <Icon size={13} className="shrink-0" />
                    <span className="truncate">{key === M.TITLE ? config.title ?? "Name" : key}</span>
                  </button>
                )}
                <div
                  onMouseDown={(e) => startResize(key, e)}
                  title="Drag to resize"
                  className="absolute -right-[3px] top-0 z-10 h-full w-[6px] cursor-col-resize hover:bg-blue-500/50"
                />
              </div>
            );
          })}
          <div ref={addAnchor} className="relative flex w-10 shrink-0 items-center justify-center">
            <button onClick={() => setAdding((v) => !v)} title="Add a property" className="rounded p-1 hover:bg-black/[.05] dark:hover:bg-white/[.07]">
              <Plus size={14} />
            </button>
            {adding && addAnchor.current && (
              <Floating anchor={addAnchor.current} minWidth={240}>
                <AddProperty onAdd={(n, t) => (p.addProperty(n, t), setAdding(false))} onClose={() => setAdding(false)} />
              </Floating>
            )}
          </div>
        </div>

        {/* rows */}
        {p.rows.map((row) => (
          <div
            key={row.path}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, items: rowMenu(row, p) });
            }}
            className="group/row flex border-b border-black/[.07] hover:bg-black/[.02] dark:border-white/[.07] dark:hover:bg-white/[.02]"
          >
            <div style={{ width: width(M.TITLE) }} className={`${cell} flex items-start gap-1 font-medium`}>
              {p.editTitle === row.path ? (
                <TitleEdit
                  initial={row.title}
                  onDone={(v) => {
                    p.setEditTitle(null);
                    if (v !== null) p.renameRow(row, v);
                  }}
                />
              ) : (
                <>
                  <button
                    onClick={(e) => p.ctx.open(row.path, e.metaKey)}
                    className={`min-w-0 flex-1 text-left ${wrap ? "break-words" : "truncate"} hover:underline`}
                    title="Open"
                  >
                    {row.title}
                  </button>
                  <button
                    onClick={() => p.setEditTitle(row.path)}
                    title="Rename"
                    className="shrink-0 rounded p-0.5 text-neutral-400 opacity-0 hover:bg-black/[.06] group-hover/row:opacity-100 dark:hover:bg-white/[.08]"
                  >
                    <Pencil size={12} />
                  </button>
                </>
              )}
            </div>
            {visible.map((key) => {
              const isEditing = editing?.path === row.path && editing.key === key;
              const type = types[key];
              return (
                <div
                  key={key}
                  style={{ width: width(key) }}
                  onClick={(e) => type !== "checkbox" && setEditing({ path: row.path, key, el: e.currentTarget })}
                  className={`${cell} ${wrap ? "" : "h-[34px] overflow-hidden"} cursor-text`}
                >
                  <div className={`flex min-h-[22px] items-center ${wrap ? "" : "overflow-hidden whitespace-nowrap"}`}>
                    <ValueView
                      type={type}
                      value={row.props[key]}
                      wrap={wrap}
                      resolveTitle={p.resolveTitle}
                      openPath={p.ctx.open}
                      openUrl={p.ctx.openUrl}
                      onToggle={() => p.setValue(row, key, !(row.props[key] === true || row.props[key] === "Yes" || row.props[key] === "true"))}
                    />
                  </div>
                  {isEditing && (
                    <CellEditor
                      type={type}
                      value={row.props[key]}
                      anchor={editing.el}
                      options={M.optionsOf(p.all, key, type)}
                      onCancel={() => setEditing(null)}
                      onCommit={(v) => {
                        setEditing(null);
                        p.setValue(row, key, v);
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
        <button onClick={() => p.newRow()} className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[13px] text-neutral-400 hover:bg-black/[.03] dark:hover:bg-white/[.03]">
          <Plus size={14} /> New
        </button>
        <div className="px-2 pt-1 text-[11.5px] text-neutral-400">
          {p.rows.length} {p.rows.length === 1 ? "row" : "rows"}
          {p.rows.length !== p.all.length && ` of ${p.all.length}`}
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

function AddProperty({ onAdd, onClose }: { onAdd: (name: string, t: M.PropType) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<M.PropType>("text");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [onClose]);
  return (
    <div ref={ref} className="mt-9 w-60 rounded-lg bg-white p-2 text-[13px] text-neutral-800 shadow-[0_0_0_1px_rgba(0,0,0,.08),0_8px_24px_rgba(0,0,0,.15)] dark:bg-neutral-800 dark:text-neutral-100">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") onAdd(name, type);
          if (e.key === "Escape") onClose();
        }}
        placeholder="Property name"
        className="mb-2 w-full rounded bg-black/[.04] px-2 py-1 outline-none dark:bg-white/[.06]"
      />
      <div className="grid grid-cols-2 gap-0.5">
        {M.PROP_TYPES.map((t) => {
          const Icon = TYPE_ICON[t.id];
          return (
            <button
              key={t.id}
              onClick={() => setType(t.id)}
              className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-left ${type === t.id ? "bg-blue-500/15 text-blue-700 dark:text-blue-300" : "hover:bg-black/[.04] dark:hover:bg-white/[.06]"}`}
            >
              <Icon size={13} /> {t.label}
            </button>
          );
        })}
      </div>
      <button onClick={() => onAdd(name, type)} className="mt-2 w-full rounded bg-blue-600 py-1 text-white disabled:opacity-40" disabled={!name.trim()}>
        Add property
      </button>
    </div>
  );
}

function SettingsMenu({
  config,
  columns,
  types,
  update,
}: {
  config: M.DbConfig;
  columns: string[];
  types: Record<string, M.PropType>;
  update: (p: Partial<M.DbConfig>) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", down, true);
    return () => window.removeEventListener("mousedown", down, true);
  }, [open]);
  const hidden = config.hidden ?? [];
  const groupable = columns.filter((c) => types[c] === "select" || types[c] === "checkbox");
  return (
    <div ref={ref} className="relative">
      <IconBtn title="View settings" onClick={() => setOpen((v) => !v)} icon={MoreHorizontal} active={open} />
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg bg-white p-1.5 text-[13px] shadow-[0_0_0_1px_rgba(0,0,0,.08),0_8px_24px_rgba(0,0,0,.15)] dark:bg-neutral-800">
          <button onClick={() => update({ wrap: !config.wrap })} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-black/[.05] dark:hover:bg-white/[.07]">
            <WrapText size={14} /> Wrap cells (taller rows)
            {config.wrap && <span className="ml-auto text-blue-500">On</span>}
          </button>
          {(config.view ?? "table") === "board" && (
            <div className="px-2 py-1.5">
              <div className="mb-1 text-[11px] font-medium text-neutral-400">Group board by</div>
              <select
                value={config.groupBy ?? groupable[0] ?? ""}
                onChange={(e) => update({ groupBy: e.target.value })}
                className="w-full rounded bg-black/[.04] px-1.5 py-1 outline-none dark:bg-white/[.06]"
              >
                {groupable.length === 0 && <option value="">No Select property yet</option>}
                {groupable.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="px-2 py-1.5">
            <div className="mb-1 text-[11px] font-medium text-neutral-400">Source folder (relative to this note)</div>
            <input
              defaultValue={config.source ?? ""}
              placeholder="this note's folder"
              onBlur={(e) => e.target.value !== (config.source ?? "") && update({ source: e.target.value || undefined })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="w-full rounded bg-black/[.04] px-1.5 py-1 outline-none dark:bg-white/[.06]"
            />
          </div>
          {hidden.length > 0 && (
            <div className="px-2 py-1.5">
              <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-neutral-400">
                <EyeOff size={11} /> Hidden properties (click to show)
              </div>
              <div className="flex flex-wrap gap-1">
                {hidden.map((h) => (
                  <button key={h} onClick={() => update({ hidden: hidden.filter((x) => x !== h) })}>
                    <Chip label={h} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- gallery ----------

function cardProps(p: ViewProps, row: M.DbRow, max: number) {
  const v = (k: string) => row.props[k];
  const unchecked = (k: string) => p.types[k] === "checkbox" && !(v(k) === true || v(k) === "Yes" || v(k) === "true");
  return p.visible.filter((k) => !M.isEmpty(v(k)) && p.types[k] !== "url" && !unchecked(k)).slice(0, max);
}

function GalleryView(p: ViewProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const covers = p.all.some((r) => r.image); // Notion-like: no empty cover strip when nothing has an image
  return (
    <div className="grid gap-3 pb-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
      {p.rows.map((row) => (
        <div
          key={row.path}
          onClick={(e) => p.editTitle !== row.path && p.ctx.open(row.path, e.metaKey)}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, items: rowMenu(row, p) });
          }}
          className="cursor-pointer overflow-hidden rounded-lg border border-black/[.09] bg-white shadow-sm transition hover:shadow-md dark:border-white/[.09] dark:bg-neutral-800/60"
        >
          {covers && (
            <div className="h-32 bg-neutral-100 dark:bg-neutral-800">
              {row.image && <img src={row.image} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false} />}
            </div>
          )}
          <div className="space-y-1 p-2.5">
            <div className="truncate font-medium">
              {p.editTitle === row.path ? (
                <TitleEdit
                  initial={row.title}
                  onDone={(v) => {
                    p.setEditTitle(null);
                    if (v !== null) p.renameRow(row, v);
                  }}
                />
              ) : (
                row.title
              )}
            </div>
            {cardProps(p, row, 3).map((k) => (
              <div key={k} className="flex min-w-0 items-center text-[12.5px] text-neutral-600 dark:text-neutral-300">
                <ValueView type={p.types[k]} value={row.props[k]} resolveTitle={p.resolveTitle} openPath={p.ctx.open} openUrl={p.ctx.openUrl} />
              </div>
            ))}
          </div>
        </div>
      ))}
      <button
        onClick={() => p.newRow()}
        className="flex min-h-[120px] items-center justify-center gap-1 rounded-lg border border-dashed border-black/[.12] text-[13px] text-neutral-400 hover:bg-black/[.02] dark:border-white/[.12]"
      >
        <Plus size={14} /> New
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

// ---------- board ----------

const DRAG = "application/x-notem-row";

function BoardView(p: ViewProps & { setConfig: (c: M.DbConfig) => void }) {
  const { config, types } = p;
  const groupable = p.visible.filter((c) => types[c] === "select" || types[c] === "checkbox");
  const key = config.groupBy && types[config.groupBy] ? config.groupBy : groupable[0];
  const [over, setOver] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  if (!key)
    return (
      <div className="py-6 text-center text-[13px] text-neutral-400">
        A board groups cards by a Select property. Add one in the Table view (the + at the end of the header).
      </div>
    );

  const type = types[key];
  const NONE = "\u0000none";
  const groupOf = (r: M.DbRow) => {
    const v = r.props[key];
    if (type === "checkbox") return v === true || v === "Yes" || v === "true" ? "Checked" : "Unchecked";
    return M.isEmpty(v) ? NONE : M.textOf(v);
  };
  const groups = type === "checkbox" ? ["Unchecked", "Checked"] : [...M.optionsOf(p.all, key, type), NONE];
  const valueFor = (g: string): PropValue | undefined => (type === "checkbox" ? g === "Checked" : g === NONE ? undefined : g);

  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {groups.map((g) => {
        const items = p.rows.filter((r) => groupOf(r) === g);
        return (
          <div
            key={g}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DRAG)) return;
              e.preventDefault();
              setOver(g);
            }}
            onDragLeave={() => setOver((o) => (o === g ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const row = p.all.find((r) => r.path === e.dataTransfer.getData(DRAG));
              if (row && groupOf(row) !== g) p.setValue(row, key, valueFor(g));
            }}
            className={`w-64 shrink-0 rounded-lg p-1.5 ${over === g ? "bg-blue-500/10" : "bg-black/[.025] dark:bg-white/[.03]"}`}
          >
            <div className="mb-1.5 flex items-center gap-2 px-1 text-[13px]">
              {g === NONE ? <span className="text-neutral-400">No {key}</span> : <Chip label={g} />}
              <span className="text-neutral-400">{items.length}</span>
            </div>
            <div className="space-y-1.5">
              {items.map((row) => (
                <div
                  key={row.path}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG, row.path);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={(e) => p.editTitle !== row.path && p.ctx.open(row.path, e.metaKey)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, items: rowMenu(row, p) });
                  }}
                  className="cursor-pointer rounded-md border border-black/[.08] bg-white p-2 shadow-sm hover:shadow dark:border-white/[.08] dark:bg-neutral-800"
                >
                  {row.image && <img src={row.image} alt="" loading="lazy" className="mb-1.5 h-24 w-full rounded object-cover" draggable={false} />}
                  <div className="font-medium">
                    {p.editTitle === row.path ? (
                      <TitleEdit
                        initial={row.title}
                        onDone={(v) => {
                          p.setEditTitle(null);
                          if (v !== null) p.renameRow(row, v);
                        }}
                      />
                    ) : (
                      row.title
                    )}
                  </div>
                  {cardProps(p, row, 3)
                    .filter((k) => k !== key)
                    .map((k) => (
                      <div key={k} className="mt-1 flex min-w-0 items-center text-[12.5px] text-neutral-600 dark:text-neutral-300">
                        <ValueView type={p.types[k]} value={row.props[k]} resolveTitle={p.resolveTitle} openPath={p.ctx.open} openUrl={p.ctx.openUrl} />
                      </div>
                    ))}
                </div>
              ))}
            </div>
            <button
              onClick={() => p.newRow(type === "checkbox" ? undefined : { key, value: g === NONE ? undefined : g })}
              className="mt-1.5 flex w-full items-center gap-1 rounded px-1.5 py-1 text-[13px] text-neutral-400 hover:bg-black/[.04] dark:hover:bg-white/[.05]"
            >
              <Plus size={14} /> New
            </button>
          </div>
        );
      })}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

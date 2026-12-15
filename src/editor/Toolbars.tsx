import { Editor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Code,
  Italic,
  Link2,
  Strikethrough,
  Trash2,
  Unlink,
  ArrowDownToLine,
  ArrowUpToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  Rows3,
  Columns3,
  Check,
  Database,
  ChevronDown,
  Copy,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowDownAZ,
  ArrowUpZA,
  TextAlignStart,
  TextAlignCenter,
  TextAlignEnd,
  MoveHorizontal,
} from "lucide-react";
import { TableAt, colAlign, tableAt, tableOps } from "./tableOps";
import type { Node as PMNode } from "@tiptap/pm/model";
import { useNoteCtx } from "./NoteContext";
import { resolveHref } from "./obsidian";
import { parentDir } from "../lib/api";
import { NodeSelection } from "@tiptap/pm/state";

const BAR =
  "flex items-center gap-0.5 rounded-lg border border-black/10 bg-white p-1 shadow-lg dark:border-white/10 dark:bg-neutral-800";

function Btn({
  on,
  title,
  active,
  danger,
  children,
}: {
  on: () => void;
  title: string;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      title={title}
      onMouseDown={(e) => {
        e.preventDefault();
        on();
      }}
      className={`flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[13px] ${
        active ? "bg-blue-500/15 text-blue-600 dark:text-blue-400" : "hover:bg-black/[.06] dark:hover:bg-white/[.08]"
      } ${danger ? "text-red-600 dark:text-red-400" : ""}`}
    >
      {children}
    </button>
  );
}

const Sep = () => <div className="mx-0.5 h-5 w-px bg-black/10 dark:bg-white/10" />;

/** Notion-style toolbar on text selection: bold, italic, strike, code, link. */
export function SelectionToolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const [href, setHref] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      href: (e.getAttributes("link").href as string) ?? "",
    }),
  });

  useEffect(() => {
    if (linking) requestAnimationFrame(() => inputRef.current?.focus());
  }, [linking]);

  const applyLink = () => {
    const url = href.trim();
    const c = editor.chain().focus().extendMarkRange("link");
    if (!url) c.unsetLink().run();
    else c.setLink({ href: /^[a-z]+:|^#|^\/|^\./i.test(url) || url.endsWith(".md") ? url : `https://${url}` }).run();
    setLinking(false);
  };

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="selectionToolbar"
      options={{ placement: "top", offset: 8 }}
      shouldShow={({ editor: e, state }) => {
        const { selection } = state;
        if (selection.empty || selection instanceof NodeSelection) return false;
        if (e.isActive("codeBlock")) return false;
        // CellSelection (multiple table cells) → let the table bar handle it
        if ((selection as any).$anchorCell) return false;
        return e.isEditable;
      }}
    >
      <div className={BAR} onMouseDown={(e) => e.stopPropagation()}>
        {linking ? (
          <div className="flex items-center gap-1 px-1">
            <input
              ref={inputRef}
              value={href}
              onChange={(e) => setHref(e.target.value)}
              placeholder="Paste link…"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  applyLink();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setLinking(false);
                  editor.commands.focus();
                }
              }}
              className="w-56 bg-transparent px-1 py-1 text-[13px] outline-none"
            />
            <Btn on={applyLink} title="Apply">
              <Check size={15} />
            </Btn>
            {s.link && (
              <Btn
                on={() => {
                  editor.chain().focus().extendMarkRange("link").unsetLink().run();
                  setLinking(false);
                }}
                title="Remove link"
              >
                <Unlink size={15} />
              </Btn>
            )}
          </div>
        ) : (
          <>
            <Btn
              on={() => {
                setHref(s.href);
                setLinking(true);
              }}
              title="Link"
              active={s.link}
            >
              <Link2 size={15} />
              <span className="ml-1">Link</span>
            </Btn>
            <Sep />
            <Btn on={() => editor.chain().focus().toggleBold().run()} title="Bold (⌘B)" active={s.bold}>
              <Bold size={15} />
            </Btn>
            <Btn on={() => editor.chain().focus().toggleItalic().run()} title="Italic (⌘I)" active={s.italic}>
              <Italic size={15} />
            </Btn>
            <Btn on={() => editor.chain().focus().toggleStrike().run()} title="Strikethrough (⌘⇧S)" active={s.strike}>
              <Strikethrough size={15} />
            </Btn>
            <Btn on={() => editor.chain().focus().toggleCode().run()} title="Code (⌘E)" active={s.code}>
              <Code size={15} />
            </Btn>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}

/**
 * If every row's first cell links to a note and those notes share one folder,
 * the table is a database export: return the view config to replace it with.
 */
export function tableAsDatabase(table: PMNode, notePath: string, root: string, paths: string[]): string | null {
  const rows: PMNode[] = [];
  table.forEach((r) => void rows.push(r));
  if (rows.length < 2) return null;
  const header: string[] = [];
  rows[0].forEach((c) => void header.push(c.textContent.trim()));
  const dirs = new Set<string>();
  for (const r of rows.slice(1)) {
    let href: string | null = null;
    r.firstChild?.descendants((n) => {
      const m = n.marks.find((m) => m.type.name === "link");
      if (m && !href) href = m.attrs.href as string;
      return !href;
    });
    if (!href) return null;
    const t = resolveHref(href, notePath, root, paths);
    if (!t || t.kind !== "note") return null;
    dirs.add(parentDir(t.path));
  }
  if (dirs.size !== 1 || header.some((h) => !h)) return null;
  const dir = [...dirs][0];
  const here = parentDir(notePath);
  const source = dir === here ? "" : dir.startsWith(here + "/") ? dir.slice(here.length + 1) : null;
  if (source === null) return null; // rows outside this note's folder tree: keep it simple
  return [source && `source: ${JSON.stringify(source)}`, `title: ${JSON.stringify(header[0])}`, `columns: ${JSON.stringify(header.slice(1))}`, "view: table"]
    .filter(Boolean)
    .join("\n");
}

/** Notion-style table controls above the table: Row ▾, Column ▾, full width, database, delete. */
export function TableToolbar({ editor }: { editor: Editor }) {
  const ctx = useNoteCtx();
  const [menu, setMenu] = useState<null | "row" | "col">(null);
  const info = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const t = tableAt(e.state);
      return t
        ? { row: t.row, col: t.col, rows: t.table.childCount, cols: t.table.child(0).childCount, align: colAlign(t), pos: t.pos }
        : null;
    },
  });
  useEffect(() => setMenu(null), [info?.pos]);

  const run = (f: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    f(editor.chain().focus()).run();
    setMenu(null);
  };
  const op = (f: (s: typeof editor.state, t: TableAt) => import("@tiptap/pm/state").Transaction | null) => {
    const t = tableAt(editor.state);
    const tr = t && f(editor.state, t);
    if (tr) editor.view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    setMenu(null);
  };
  const dbConfig = (() => {
    const t = tableAt(editor.state);
    return t && ctx?.root ? tableAsDatabase(t.table, ctx.path, ctx.root, ctx.paths) : null;
  })();
  const toDatabase = () => {
    const t = tableAt(editor.state);
    if (!t || !dbConfig) return;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: t.pos, to: t.pos + t.table.nodeSize }, { type: "notemDatabase", attrs: { config: dbConfig } })
      .run();
  };

  const header = info?.row === 0;
  const rowItems: MenuEntry[] = [
    { icon: ArrowUpToLine, label: "Insert row above", on: () => run((c) => c.addRowBefore()), off: header },
    { icon: ArrowDownToLine, label: "Insert row below", on: () => run((c) => c.addRowAfter()) },
    { icon: Copy, label: "Duplicate row", on: () => op(tableOps.duplicateRow), off: header },
    "sep",
    { icon: ArrowUp, label: "Move up", on: () => op((s, t) => tableOps.moveRow(s, t, -1)), off: !info || info.row <= 1 },
    { icon: ArrowDown, label: "Move down", on: () => op((s, t) => tableOps.moveRow(s, t, 1)), off: !info || header || info.row >= info.rows - 1 },
    "sep",
    { icon: Rows3, label: "Delete row", on: () => run((c) => c.deleteRow()), off: header, danger: true },
  ];
  const colItems: MenuEntry[] = [
    { icon: ArrowLeftToLine, label: "Insert column left", on: () => run((c) => c.addColumnBefore()) },
    { icon: ArrowRightToLine, label: "Insert column right", on: () => run((c) => c.addColumnAfter()) },
    "sep",
    { icon: ArrowLeft, label: "Move left", on: () => op((s, t) => tableOps.moveCol(s, t, -1)), off: !info || info.col === 0 },
    { icon: ArrowRight, label: "Move right", on: () => op((s, t) => tableOps.moveCol(s, t, 1)), off: !info || info.col >= info.cols - 1 },
    "sep",
    { icon: ArrowDownAZ, label: "Sort A → Z", on: () => op((s, t) => tableOps.sortCol(s, t, 1)), off: !info || info.rows < 3 },
    { icon: ArrowUpZA, label: "Sort Z → A", on: () => op((s, t) => tableOps.sortCol(s, t, -1)), off: !info || info.rows < 3 },
    "sep",
    { icon: TextAlignStart, label: "Align left", on: () => op((s, t) => tableOps.alignCol(s, t, info?.align === "left" ? null : "left")), checked: info?.align === "left" },
    { icon: TextAlignCenter, label: "Align center", on: () => op((s, t) => tableOps.alignCol(s, t, info?.align === "center" ? null : "center")), checked: info?.align === "center" },
    { icon: TextAlignEnd, label: "Align right", on: () => op((s, t) => tableOps.alignCol(s, t, info?.align === "right" ? null : "right")), checked: info?.align === "right" },
    "sep",
    { icon: Columns3, label: "Delete column", on: () => run((c) => c.deleteColumn()), off: (info?.cols ?? 0) <= 1, danger: true },
  ];

  const tab = (id: "row" | "col", label: string) => (
    <button
      onMouseDown={(e) => {
        e.preventDefault();
        setMenu((m) => (m === id ? null : id));
      }}
      className={`flex h-7 items-center gap-1 rounded-md px-2 text-[13px] ${
        menu === id ? "bg-black/[.07] dark:bg-white/[.1]" : "hover:bg-black/[.06] dark:hover:bg-white/[.08]"
      }`}
    >
      {label}
      <ChevronDown size={13} className="text-neutral-400" />
    </button>
  );

  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableToolbar"
      options={{ placement: "top-start", offset: 6, flip: false, shift: true }}
      getReferencedVirtualElement={() => {
        // anchor to the whole table, not the caret
        const t = tableAt(editor.state);
        const dom = t && (editor.view.nodeDOM(t.pos) as HTMLElement | null);
        const el = dom?.querySelector?.("table") ?? dom;
        return el ? { getBoundingClientRect: () => el.getBoundingClientRect() } : null;
      }}
      shouldShow={({ editor: e, state }) => e.isActive("table") && (state.selection.empty || !!(state.selection as any).$anchorCell)}
    >
      <div className="relative">
        <div className={BAR}>
          {tab("row", header ? "Header row" : `Row ${info?.row ?? ""}`)}
          {tab("col", `Column ${(info?.col ?? 0) + 1}`)}
          {ctx?.toggleWide && (
            <>
              <Sep />
              <Btn on={ctx.toggleWide} title={ctx.wide ? "Back to normal width" : "Full width page"} active={ctx.wide}>
                <MoveHorizontal size={15} />
                <span className="ml-1">Full width</span>
              </Btn>
            </>
          )}
          {dbConfig && (
            <>
              <Sep />
              <Btn on={toDatabase} title="Turn into database (table, gallery, board views of the linked notes)">
                <Database size={15} className="text-blue-500" />
              </Btn>
            </>
          )}
          <Sep />
          <Btn on={() => run((c) => c.deleteTable())} title="Delete table" danger>
            <Trash2 size={15} />
          </Btn>
        </div>
        {menu && <MenuList items={menu === "row" ? rowItems : colItems} left={menu === "row" ? 0 : 84} />}
      </div>
    </BubbleMenu>
  );
}

type MenuEntry =
  | "sep"
  | { icon: React.ComponentType<{ size?: number; className?: string }>; label: string; on: () => void; off?: boolean; danger?: boolean; checked?: boolean };

function MenuList({ items, left }: { items: MenuEntry[]; left: number }) {
  return (
    <div
      style={{ left }}
      className="absolute top-full z-50 mt-1 w-52 rounded-lg border border-black/10 bg-white p-1 shadow-xl dark:border-white/10 dark:bg-neutral-800"
    >
      {items.map((it, i) =>
        it === "sep" ? (
          <div key={i} className="mx-1 my-1 h-px bg-black/[.07] dark:bg-white/[.08]" />
        ) : (
          <button
            key={i}
            disabled={it.off}
            onMouseDown={(e) => {
              e.preventDefault();
              if (!it.off) it.on();
            }}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] disabled:opacity-35 ${
              it.off ? "" : "hover:bg-black/[.05] dark:hover:bg-white/[.07]"
            } ${it.danger ? "text-red-600 dark:text-red-400" : ""}`}
          >
            <it.icon size={15} className={it.danger ? "" : "text-neutral-500 dark:text-neutral-400"} />
            <span className="flex-1">{it.label}</span>
            {it.checked && <Check size={14} className="text-blue-500" />}
          </button>
        ),
      )}
    </div>
  );
}

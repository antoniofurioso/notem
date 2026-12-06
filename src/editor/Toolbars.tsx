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
} from "lucide-react";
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
const HSep = () => <div className="my-0.5 h-px w-5 bg-black/10 dark:bg-white/10" />;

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

/** Row / column controls while the cursor is inside a table. */
export function TableToolbar({ editor }: { editor: Editor }) {
  const ctx = useNoteCtx();
  const run = (f: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => f(editor.chain().focus()).run();
  const tableAt = () => {
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "table") return { node: $from.node(d), pos: $from.before(d) };
    return null;
  };
  const dbConfig = (() => {
    const t = tableAt();
    return t && ctx?.root ? tableAsDatabase(t.node, ctx.path, ctx.root, ctx.paths) : null;
  })();
  const toDatabase = () => {
    const t = tableAt();
    if (!t || !dbConfig) return;
    editor
      .chain()
      .focus()
      .insertContentAt({ from: t.pos, to: t.pos + t.node.nodeSize }, { type: "notemDatabase", attrs: { config: dbConfig } })
      .run();
  };
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="tableToolbar"
      options={{ placement: "right-start", offset: 6, flip: false, shift: true }}
      getReferencedVirtualElement={() => {
        // anchor to the whole table, not the caret
        const { $from } = editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === "table") {
            const dom = editor.view.nodeDOM($from.before(d)) as HTMLElement | null;
            const el = dom?.querySelector?.("table") ?? dom;
            if (el) return { getBoundingClientRect: () => el.getBoundingClientRect() };
          }
        }
        return null;
      }}
      shouldShow={({ editor: e, state }) => e.isActive("table") && (state.selection.empty || !!(state.selection as any).$anchorCell)}
    >
      <div className={`${BAR} flex-col`}>
        <Btn on={() => run((c) => c.addRowBefore())} title="Add row above">
          <ArrowUpToLine size={15} />
        </Btn>
        <Btn on={() => run((c) => c.addRowAfter())} title="Add row below">
          <ArrowDownToLine size={15} />
        </Btn>
        <Btn on={() => run((c) => c.deleteRow())} title="Delete row" danger>
          <Rows3 size={15} />
        </Btn>
        <HSep />
        <Btn on={() => run((c) => c.addColumnBefore())} title="Add column left">
          <ArrowLeftToLine size={15} />
        </Btn>
        <Btn on={() => run((c) => c.addColumnAfter())} title="Add column right">
          <ArrowRightToLine size={15} />
        </Btn>
        <Btn on={() => run((c) => c.deleteColumn())} title="Delete column" danger>
          <Columns3 size={15} />
        </Btn>
        <HSep />
        <Btn on={() => run((c) => c.deleteTable())} title="Delete table" danger>
          <Trash2 size={15} />
        </Btn>
        {dbConfig && (
          <>
            <HSep />
            <Btn on={toDatabase} title="Turn into database (table, gallery, board views of the linked notes)">
              <Database size={15} className="text-blue-500" />
            </Btn>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}

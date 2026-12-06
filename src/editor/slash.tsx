import { Editor, Extension, Range, ReactRenderer } from "@tiptap/react";
import Suggestion, { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { fuzzyScore } from "../lib/fuzzy";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import {
  CheckSquare,
  Code2,
  Heading1,
  ImageIcon,
  MessageSquareQuote,
  Table as TableIcon,
  Database as DatabaseIcon,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  LucideIcon,
  Minus,
  Quote,
  Type,
} from "lucide-react";

export const PICK_IMAGE_EVENT = "notem:pick-image";
export const NEW_DATABASE_EVENT = "notem:new-database";

export type SlashItem = {
  title: string;
  hint: string;
  icon: LucideIcon;
  keywords: string[];
  run: (editor: Editor, range: Range) => void;
};

const chain = (e: Editor, r: Range) => e.chain().focus().deleteRange(r);

export const SLASH_ITEMS: SlashItem[] = [
  { title: "Text", hint: "Plain paragraph", icon: Type, keywords: ["paragraph", "p"], run: (e, r) => chain(e, r).setParagraph().run() },
  { title: "Heading 1", hint: "Big section heading", icon: Heading1, keywords: ["h1", "title"], run: (e, r) => chain(e, r).setHeading({ level: 1 }).run() },
  { title: "Heading 2", hint: "Medium section heading", icon: Heading2, keywords: ["h2", "subtitle"], run: (e, r) => chain(e, r).setHeading({ level: 2 }).run() },
  { title: "Heading 3", hint: "Small section heading", icon: Heading3, keywords: ["h3"], run: (e, r) => chain(e, r).setHeading({ level: 3 }).run() },
  { title: "Bulleted list", hint: "Simple bulleted list", icon: List, keywords: ["ul", "bullet", "-"], run: (e, r) => chain(e, r).toggleBulletList().run() },
  { title: "Numbered list", hint: "List with numbering", icon: ListOrdered, keywords: ["ol", "ordered", "1."], run: (e, r) => chain(e, r).toggleOrderedList().run() },
  { title: "To-do list", hint: "Track tasks with checkboxes", icon: CheckSquare, keywords: ["todo", "task", "check", "[]"], run: (e, r) => chain(e, r).toggleTaskList().run() },
  { title: "Quote", hint: "Capture a quote", icon: Quote, keywords: ["blockquote", ">"], run: (e, r) => chain(e, r).toggleBlockquote().run() },
  {
    title: "Callout",
    hint: "Make writing stand out",
    icon: MessageSquareQuote,
    keywords: ["note", "info", "tip", "warning", "aside", "[!"],
    run: (e, r) => {
      chain(e, r).run();
      const $p = e.state.selection.$from;
      const empty = $p.parent.content.size === 0;
      const at = empty ? $p.before() : $p.after();
      const callout = {
        type: "blockquote",
        content: [{ type: "paragraph", content: [{ type: "text", text: "[!note]" }] }, { type: "paragraph" }],
      };
      e.chain()
        .insertContentAt(empty ? { from: $p.before(), to: $p.after() } : at, callout)
        .setTextSelection(at + 1 + 9 + 1)
        .focus()
        .run();
    },
  },
  { title: "Code", hint: "Code block", icon: Code2, keywords: ["codeblock", "```", "pre"], run: (e, r) => chain(e, r).toggleCodeBlock().run() },
  { title: "Divider", hint: "Visual separator", icon: Minus, keywords: ["hr", "line", "---", "separator"], run: (e, r) => chain(e, r).setHorizontalRule().run() },
  { title: "Table", hint: "Simple table", icon: TableIcon, keywords: ["grid", "rows", "columns"], run: (e, r) => chain(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  {
    title: "Database",
    hint: "Table, gallery or board of notes",
    icon: DatabaseIcon,
    keywords: ["db", "gallery", "board", "kanban", "notion", "view"],
    run: (e, r) => {
      chain(e, r).run();
      window.dispatchEvent(new CustomEvent(NEW_DATABASE_EVENT, { detail: e }));
    },
  },
  {
    title: "Image",
    hint: "Upload from your Mac",
    icon: ImageIcon,
    keywords: ["picture", "photo", "img", "upload"],
    run: (e, r) => {
      chain(e, r).run();
      window.dispatchEvent(new CustomEvent(PICK_IMAGE_EVENT, { detail: e }));
    },
  },
];

export function filterSlashItems(query: string): SlashItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return SLASH_ITEMS;
  return SLASH_ITEMS.filter(
    (i) => i.title.toLowerCase().includes(q) || i.keywords.some((k) => k.startsWith(q)),
  );
}

type ListHandle = { onKeyDown: (p: SuggestionKeyDownProps) => boolean };

const SlashList = forwardRef<ListHandle, SuggestionProps<SlashItem>>(function SlashList(props, ref) {
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => setIndex(0), [props.items]);
  useLayoutEffect(() => {
    listRef.current?.querySelector(`[data-i="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const pick = (i: number) => {
    const item = props.items[i];
    if (item) props.command(item);
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      const n = props.items.length;
      if (!n) return false;
      if (event.key === "ArrowDown") return setIndex((i) => (i + 1) % n), true;
      if (event.key === "ArrowUp") return setIndex((i) => (i + n - 1) % n), true;
      if (event.key === "Enter" || event.key === "Tab") return pick(index), true;
      return false;
    },
  }));

  if (!props.items.length) {
    return <div className="slash-menu px-3 py-2 text-[13px] text-neutral-400">No results</div>;
  }
  return (
    <div ref={listRef} className="slash-menu max-h-80 w-72 overflow-y-auto p-1">
      <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-neutral-400">Blocks</div>
      {props.items.map((item, i) => {
        const Icon = item.icon;
        return (
          <button
            key={item.title}
            data-i={i}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              pick(i);
            }}
            className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left ${
              i === index ? "bg-black/[.06] dark:bg-white/[.08]" : ""
            }`}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-black/10 bg-white dark:border-white/10 dark:bg-neutral-900">
              <Icon size={18} strokeWidth={1.75} />
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] leading-tight">{item.title}</span>
              <span className="block truncate text-[12px] text-neutral-400">{item.hint}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
});

function place(el: HTMLElement, rect: DOMRect | null | undefined) {
  if (!rect) return;
  const h = el.offsetHeight || 320;
  const below = rect.bottom + 6;
  const top = below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below;
  el.style.top = `${top}px`;
  el.style.left = `${Math.min(rect.left, window.innerWidth - 300)}px`;
}

/** Notion-style "/" command menu. */
export const SlashCommand = Extension.create({
  name: "slashCommand",
  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem>({
        editor: this.editor,
        char: "/",
        allowSpaces: false,
        // don't trigger inside code blocks
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query }) => filterSlashItems(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let r: ReactRenderer<ListHandle, SuggestionProps<SlashItem>> | null = null;
          const wrap = document.createElement("div");
          wrap.className =
            "fixed z-50 rounded-lg border border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-neutral-800";
          return {
            onStart: (props) => {
              r = new ReactRenderer(SlashList, { props, editor: props.editor });
              wrap.appendChild(r.element);
              document.body.appendChild(wrap);
              requestAnimationFrame(() => place(wrap, props.clientRect?.()));
            },
            onUpdate: (props) => {
              r?.updateProps(props);
              place(wrap, props.clientRect?.());
            },
            onKeyDown: (props) => {
              if (props.event.key === "Escape") {
                wrap.remove();
                return true;
              }
              return r?.ref?.onKeyDown(props) ?? false;
            },
            onExit: () => {
              wrap.remove();
              r?.destroy();
              r = null;
            },
          };
        },
      }),
    ];
  },
});

// ---------- [[ note suggestions ----------

export type NoteRef = { title: string; rel: string };

const WikiList = forwardRef<ListHandle, SuggestionProps<NoteRef>>(function WikiList(props, ref) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [props.items]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      const n = props.items.length;
      if (!n) return false;
      if (event.key === "ArrowDown") return setIndex((i) => (i + 1) % n), true;
      if (event.key === "ArrowUp") return setIndex((i) => (i + n - 1) % n), true;
      if (event.key === "Enter" || event.key === "Tab") return props.command(props.items[index]), true;
      return false;
    },
  }));
  if (!props.items.length) return <div className="px-3 py-2 text-[13px] text-neutral-400">No matching notes — type a name and close with ]]</div>;
  return (
    <div className="max-h-72 w-80 overflow-y-auto p-1">
      {props.items.map((n, i) => (
        <button
          key={n.rel}
          onMouseEnter={() => setIndex(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            props.command(n);
          }}
          className={`flex w-full flex-col rounded-md px-2 py-1 text-left ${i === index ? "bg-black/[.06] dark:bg-white/[.08]" : ""}`}
        >
          <span className="truncate text-[14px]">{n.title}</span>
          {n.rel !== n.title && <span className="truncate text-[11px] text-neutral-400">{n.rel}</span>}
        </button>
      ))}
    </div>
  );
});

export function popupRenderer<T, H extends ListHandle>(Comp: React.ComponentType<SuggestionProps<T> & React.RefAttributes<H>>) {
  return () => {
    let r: ReactRenderer<H, SuggestionProps<T>> | null = null;
    const wrap = document.createElement("div");
    wrap.className = "fixed z-50 rounded-lg border border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-neutral-800";
    return {
      onStart: (props: SuggestionProps<T>) => {
        r = new ReactRenderer(Comp as any, { props, editor: props.editor }) as any;
        wrap.appendChild(r!.element);
        document.body.appendChild(wrap);
        requestAnimationFrame(() => place(wrap, props.clientRect?.()));
      },
      onUpdate: (props: SuggestionProps<T>) => {
        r?.updateProps(props);
        place(wrap, props.clientRect?.());
      },
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (props.event.key === "Escape") {
          wrap.remove();
          return true;
        }
        return r?.ref?.onKeyDown(props) ?? false;
      },
      onExit: () => {
        wrap.remove();
        r?.destroy();
        r = null;
      },
    };
  };
}

export const WikiSuggest = Extension.create<{ getNotes: () => NoteRef[] }>({
  name: "wikiSuggest",
  addOptions() {
    return { getNotes: () => [] };
  },
  addProseMirrorPlugins() {
    return [
      Suggestion<NoteRef>({
        editor: this.editor,
        pluginKey: new PluginKey("wikiSuggest"),
        char: "[[",
        allowSpaces: true,
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query }) =>
          this.options
            .getNotes()
            .map((n) => ({ n, s: Math.max(fuzzyScore(query, n.title), fuzzyScore(query, n.rel) - 50) }))
            .filter((x) => x.s >= 0)
            .sort((a, b) => b.s - a.s)
            .slice(0, 30)
            .map((x) => x.n),
        command: ({ editor, range, props }) => {
          // swallow an auto-closed "]]" right after the query
          const after = editor.state.doc.textBetween(range.to, Math.min(range.to + 2, editor.state.doc.content.size));
          const to = after === "]]" ? range.to + 2 : range.to;
          editor.chain().focus().insertContentAt({ from: range.from, to }, `[[${props.rel}]] `).run();
        },
        render: popupRenderer<NoteRef, ListHandle>(WikiList),
      }),
    ];
  },
});

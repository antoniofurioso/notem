import { useEffect, useRef, useState } from "react";
import { ChevronRight, FileText, Files, Folder, FolderOpen, Home, Image as ImageIcon, FileType2 } from "lucide-react";
import { ContextMenu, MenuItem } from "../components/ContextMenu";
import { TreeNode, api, fileKind, isWithin, parentDir } from "../lib/api";

export type SidebarActions = {
  /** mode: replace current tab, new tab (⌘-click) or the pane to the right */
  open: (path: string, mode?: "replace" | "tab" | "split") => void;
  newNote: (dir: string) => void;
  newFolder: (dir: string) => void;
  rename: (path: string, newName: string) => void | Promise<void>;
  move: (path: string, destDir: string) => void | Promise<void>;
  trash: (path: string) => void | Promise<void>;
};

type Props = {
  tree: TreeNode;
  activePath: string | null;
  renaming: string | null;
  setRenaming: (p: string | null) => void;
  actions: SidebarActions;
};

const DRAG_MIME = "application/x-notem-path";

export function Sidebar({ tree, activePath, renaming, setRenaming, actions }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; item: Item | null } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  // Reveal the active note / item being renamed.
  useEffect(() => {
    const target = renaming ?? activePath;
    if (!target) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (let d = parentDir(target); isWithin(d, tree.path) && d !== tree.path; d = parentDir(d)) next.add(d);
      return next.size === prev.size ? prev : next;
    });
  }, [activePath, renaming, tree.path]);

  const toggle = (p: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(p) ? next.delete(p) : next.add(p);
      return next;
    });

  const menuItems = (item: Item | null): MenuItem[] => {
    const node = item?.node ?? null;
    const note = item ? (item.note ?? (node!.isDir ? null : node!.path)) : null;
    const paths = item ? (item.note ? [item.node.path, item.note] : [item.node.path]) : [];
    const dir = node ? (node.isDir ? node.path : parentDir(node.path)) : tree.path;
    const items: MenuItem[] = [];
    if (note) {
      items.push(
        { label: "Open in new tab", onSelect: () => actions.open(note, "tab") },
        { label: "Open to the right", onSelect: () => actions.open(note, "split") },
        "separator",
      );
    }
    items.push(
      { label: node?.isDir ? "New subpage" : "New note", onSelect: () => actions.newNote(dir) },
      { label: "New folder", onSelect: () => actions.newFolder(dir) },
    );
    if (node) {
      items.push(
        "separator",
        { label: "Rename", onSelect: () => setRenaming(node.path) },
        { label: "Show in Finder", onSelect: () => void api.revealInFinder(note ?? node.path).catch(() => {}) },
        "separator",
        {
          label: "Move to Trash",
          danger: true,
          onSelect: async () => {
            for (const p of paths) await actions.trash(p);
          },
        },
      );
    }
    return items;
  };

  const dropProps = (dir: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDropTarget(dir);
    },
    onDragLeave: (e: React.DragEvent) => {
      e.stopPropagation();
      setDropTarget((t) => (t === dir ? null : t));
    },
    onDrop: async (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      let srcs: string[] = [];
      try {
        srcs = JSON.parse(e.dataTransfer.getData(DRAG_MIME) || "[]");
      } catch {
        return;
      }
      const head = srcs[0];
      if (!head || parentDir(head) === dir || isWithin(dir, head)) return;
      for (const src of srcs) await actions.move(src, dir);
    },
  });

  const rowCls = (active: boolean, drop: boolean) =>
    `mx-1.5 flex h-7 cursor-default items-center gap-1 truncate rounded-md pr-2 text-[13px] ${
      active
        ? "bg-blue-500/[.12] text-blue-700 dark:bg-blue-400/[.16] dark:text-blue-200"
        : drop
          ? "bg-blue-500/20"
          : "hover:bg-black/[.045] dark:hover:bg-white/[.06]"
    }`;

  const renderItem = (item: Item, depth: number, home = false): React.ReactNode => {
    const { node, note } = item;
    const isOpen = expanded.has(node.path);
    const openPath = note ?? (node.isDir ? null : node.path);
    const active = openPath !== null && openPath === activePath;
    const label = node.isDir ? node.name : node.name.replace(/\.md$/i, "");
    const paths = note ? [node.path, note] : [node.path];
    const hasKids = node.isDir && (node.children?.length ?? 0) > 0;
    const kind = node.isDir ? null : fileKind(node.path);
    const iconCls = active ? "text-blue-600 dark:text-blue-300" : "text-neutral-400 dark:text-neutral-500";

    const icon = home ? (
      <Home size={15} strokeWidth={2} />
    ) : note ? (
      hasKids ? <Files size={15} strokeWidth={1.75} /> : <FileText size={15} strokeWidth={1.75} />
    ) : node.isDir ? (
      isOpen ? <FolderOpen size={15} strokeWidth={1.75} /> : <Folder size={15} strokeWidth={1.75} />
    ) : kind === "image" ? (
      <ImageIcon size={15} strokeWidth={1.75} />
    ) : kind === "pdf" ? (
      <FileType2 size={15} strokeWidth={1.75} className="text-red-400" />
    ) : (
      <FileText size={15} strokeWidth={1.75} />
    );

    return (
      <div key={node.path} {...(node.isDir ? dropProps(node.path) : {})}>
        <div
          draggable={!renaming || !paths.includes(renaming)}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_MIME, JSON.stringify(paths));
            e.dataTransfer.effectAllowed = "move";
          }}
          onClick={(e) => {
            if (openPath) {
              actions.open(openPath, e.metaKey ? "tab" : "replace");
              if (node.isDir && !isOpen) toggle(node.path);
            } else toggle(node.path);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ x: e.clientX, y: e.clientY, item });
          }}
          title={home ? "Home page of this workspace" : undefined}
          style={{ paddingLeft: 8 + depth * INDENT }}
          className={`${rowCls(active, dropTarget === node.path)} ${
            home ? "h-8 font-semibold" : node.isDir ? "font-medium" : "text-neutral-600 dark:text-neutral-300"
          } ${active ? "!text-blue-700 dark:!text-blue-200" : ""}`}
        >
          <span
            onClick={(e) => {
              if (!hasKids) return;
              e.stopPropagation();
              toggle(node.path);
            }}
            className="-my-1 flex w-3.5 shrink-0 justify-center self-stretch rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
          >
            {hasKids && (
              <ChevronRight size={12} strokeWidth={2.25} className={`self-center transition-transform ${isOpen ? "rotate-90" : ""}`} />
            )}
          </span>
          <span className={`mr-1 shrink-0 ${home && !active ? "text-neutral-700 dark:text-neutral-200" : iconCls}`}>{icon}</span>
          {renaming && paths.includes(renaming) ? (
            <RenameInput
              initial={label}
              onDone={async (v) => {
                setRenaming(null);
                if (v && v !== label) for (const p of paths) await actions.rename(p, v);
              }}
            />
          ) : (
            <span className="truncate">{label}</span>
          )}
        </div>
        {node.isDir && isOpen && (
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-1 top-0 w-px bg-black/[.08] dark:bg-white/[.08]"
              style={{ left: 6 + 8 + depth * INDENT + 7 }}
            />
            {pairUp(node.children ?? []).map((c) => renderItem(c, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  const items = pairUp(tree.children ?? []);
  const homeItem = findHome(items);
  const rest = homeItem ? items.filter((i) => i !== homeItem) : items;

  return (
    <div
      className={`h-full overflow-y-auto pb-6 ${dropTarget === tree.path ? "bg-blue-500/10" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, item: null });
      }}
      {...dropProps(tree.path)}
    >
      {homeItem && (
        <div className="mb-2 border-b border-black/[.06] pb-2 dark:border-white/[.06]">{renderItem(homeItem, 0, true)}</div>
      )}
      {homeItem && rest.length > 0 && (
        <div className="px-4 pb-1 pt-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
          Notes
        </div>
      )}
      {rest.map((c) => renderItem(c, 0))}
      {tree.children?.length === 0 && (
        <div className="px-4 py-2 text-[13px] text-neutral-400">No notes yet. Press ⌘N.</div>
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.item)} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

const INDENT = 14;
const HOME_NAMES = /^(home|index|readme|start here|welcome)$/i;

/** One sidebar row: a file, a folder, or a page with subpages (`X.md` + `X/`, as Notion exports them). */
type Item = { node: TreeNode; note?: string };

/** Merge each `X.md` with its sibling folder `X/` into one row; the folder holds its subpages. */
export function pairUp(children: TreeNode[]): Item[] {
  const notes = new Map<string, TreeNode>();
  for (const c of children) if (!c.isDir && /\.md$/i.test(c.name)) notes.set(c.name.slice(0, -3).toLowerCase(), c);
  const used = new Set<string>();
  const out: Item[] = [];
  for (const c of children) {
    if (!c.isDir) continue;
    const n = notes.get(c.name.toLowerCase());
    if (n) used.add(n.path);
    out.push({ node: c, note: n?.path });
  }
  for (const c of children) if (!c.isDir && !used.has(c.path)) out.push({ node: c });
  // Keep the tree's original order (folders first, then files, as listed).
  const order = new Map(children.map((c, i) => [c.path, i]));
  return out.sort((a, b) => order.get(a.node.path)! - order.get(b.node.path)!);
}

/** The workspace's home page: a top-level note named Home/Index/README…, else the only top-level page. */
export function findHome(items: Item[]): Item | undefined {
  const isPage = (i: Item) => !!i.note || (!i.node.isDir && /\.md$/i.test(i.node.name));
  const label = (i: Item) => (i.node.isDir ? i.node.name : i.node.name.replace(/\.md$/i, ""));
  const named = items.find((i) => isPage(i) && HOME_NAMES.test(label(i)));
  if (named) return named;
  const pages = items.filter(isPage);
  return pages.length === 1 && pages[0].note ? pages[0] : undefined;
}

function RenameInput({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (val: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(val?.trim() || null);
  };
  return (
    <input
      autoFocus
      value={v}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(null);
      }}
      className="min-w-0 flex-1 rounded bg-white px-1 outline outline-2 outline-blue-500 dark:bg-neutral-900"
    />
  );
}

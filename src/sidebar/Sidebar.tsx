import { useEffect, useRef, useState } from "react";
import { ChevronRight, FileText, Folder, FolderOpen, Image as ImageIcon, FileType2 } from "lucide-react";
import { ContextMenu, MenuItem } from "../components/ContextMenu";
import { TreeNode, api, fileKind, isWithin, parentDir } from "../lib/api";

export type SidebarActions = {
  /** mode: replace current tab, new tab (⌘-click) or the pane to the right */
  open: (path: string, mode?: "replace" | "tab" | "split") => void;
  newNote: (dir: string) => void;
  newFolder: (dir: string) => void;
  rename: (path: string, newName: string) => void;
  move: (path: string, destDir: string) => void;
  trash: (path: string) => void;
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
  const [menu, setMenu] = useState<{ x: number; y: number; node: TreeNode | null } | null>(null);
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

  const menuItems = (node: TreeNode | null): MenuItem[] => {
    const dir = node ? (node.isDir ? node.path : parentDir(node.path)) : tree.path;
    const items: MenuItem[] = [];
    if (node && !node.isDir) {
      items.push(
        { label: "Open in new tab", onSelect: () => actions.open(node.path, "tab") },
        { label: "Open to the right", onSelect: () => actions.open(node.path, "split") },
        "separator",
      );
    }
    items.push(
      { label: "New note", onSelect: () => actions.newNote(dir) },
      { label: "New folder", onSelect: () => actions.newFolder(dir) },
    );
    if (node) {
      items.push(
        "separator",
        { label: "Rename", onSelect: () => setRenaming(node.path) },
        { label: "Show in Finder", onSelect: () => void api.revealInFinder(node.path).catch(() => {}) },
        "separator",
        { label: "Move to Trash", danger: true, onSelect: () => actions.trash(node.path) },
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
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      const src = e.dataTransfer.getData(DRAG_MIME);
      if (src && parentDir(src) !== dir && !isWithin(dir, src)) actions.move(src, dir);
    },
  });

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const isOpen = expanded.has(node.path);
    const active = node.path === activePath;
    const pad = { paddingLeft: 8 + depth * 14 };
    const label = node.isDir ? node.name : node.name.replace(/\.md$/i, "");

    return (
      <div key={node.path} {...(node.isDir ? dropProps(node.path) : {})}>
        <div
          draggable={renaming !== node.path}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_MIME, node.path);
            e.dataTransfer.effectAllowed = "move";
          }}
          onClick={(e) => (node.isDir ? toggle(node.path) : actions.open(node.path, e.metaKey ? "tab" : "replace"))}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ x: e.clientX, y: e.clientY, node });
          }}
          style={pad}
          className={`mx-1.5 flex h-7 items-center gap-1 truncate rounded-md pr-2 text-[13px] ${
            active
              ? "bg-black/[.08] font-medium dark:bg-white/[.1]"
              : dropTarget === node.path
                ? "bg-blue-500/20"
                : "hover:bg-black/[.04] dark:hover:bg-white/[.05]"
          }`}
        >
          <span className="flex w-3.5 shrink-0 justify-center text-neutral-400">
            {node.isDir && (
              <ChevronRight size={12} strokeWidth={2.25} className={`transition-transform ${isOpen ? "rotate-90" : ""}`} />
            )}
          </span>
          <span className="mr-1 shrink-0 text-neutral-400 dark:text-neutral-500">
            {node.isDir ? (
              isOpen ? <FolderOpen size={15} strokeWidth={1.75} /> : <Folder size={15} strokeWidth={1.75} />
            ) : fileKind(node.path) === "image" ? (
              <ImageIcon size={15} strokeWidth={1.75} />
            ) : fileKind(node.path) === "pdf" ? (
              <FileType2 size={15} strokeWidth={1.75} className="text-red-400" />
            ) : (
              <FileText size={15} strokeWidth={1.75} />
            )}
          </span>
          {renaming === node.path ? (
            <RenameInput
              initial={label}
              onDone={(v) => {
                setRenaming(null);
                if (v && v !== label) actions.rename(node.path, v);
              }}
            />
          ) : (
            <span className="truncate">{label}</span>
          )}
        </div>
        {node.isDir && isOpen && node.children?.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <div
      className={`h-full overflow-y-auto pb-6 ${dropTarget === tree.path ? "bg-blue-500/10" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, node: null });
      }}
      {...dropProps(tree.path)}
    >
      {tree.children?.map((c) => renderNode(c, 0))}
      {tree.children?.length === 0 && (
        <div className="px-4 py-2 text-[13px] text-neutral-400">No notes yet. Press ⌘N.</div>
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.node)} onClose={() => setMenu(null)} />
      )}
    </div>
  );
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

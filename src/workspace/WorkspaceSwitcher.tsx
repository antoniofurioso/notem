import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, FolderPlus, Settings2, Trash2, X } from "lucide-react";
import type { Workspace } from "../lib/workspaces";
import { Palette } from "../components/Palette";
import { fuzzyScore } from "../lib/fuzzy";

/** Sidebar header: current workspace name; click for the list. */
export function WorkspaceMenu({
  current,
  workspaces,
  onSwitch,
  onAdd,
  onManage,
}: {
  current: string;
  workspaces: Workspace[];
  onSwitch: (path: string) => void;
  onAdd: () => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open]);

  const name = workspaces.find((w) => w.path === current)?.name ?? current.slice(current.lastIndexOf("/") + 1);
  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-black/[.05] dark:hover:bg-white/[.07]";

  return (
    <div ref={ref} className="relative mx-2 mb-1">
      <button
        onClick={() => setOpen((v) => !v)}
        title={current}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[13px] font-semibold hover:bg-black/[.04] dark:hover:bg-white/[.05]"
      >
        <span className="truncate">{name}</span>
        <ChevronDown size={13} className="shrink-0 text-neutral-400" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-black/10 bg-white p-1 shadow-xl dark:border-white/10 dark:bg-neutral-800">
          <div className="px-2 pb-1 pt-1 text-[11px] font-medium text-neutral-400">Workspaces</div>
          <div className="max-h-72 overflow-y-auto">
            {workspaces.map((w) => (
              <button
                key={w.path}
                title={w.path}
                onClick={() => {
                  setOpen(false);
                  if (w.path !== current) onSwitch(w.path);
                }}
                className={item}
              >
                <span className="w-3.5 shrink-0">{w.path === current && <Check size={14} className="text-blue-500" />}</span>
                <span className="truncate">{w.name}</span>
              </button>
            ))}
          </div>
          <div className="my-1 h-px bg-black/10 dark:bg-white/10" />
          <button className={item} onClick={() => (setOpen(false), onAdd())}>
            <FolderPlus size={14} className="shrink-0 text-neutral-400" /> Add workspace…
          </button>
          <button className={item} onClick={() => (setOpen(false), onManage())}>
            <Settings2 size={14} className="shrink-0 text-neutral-400" /> Manage workspaces…
          </button>
        </div>
      )}
    </div>
  );
}

/** ⌘⌥O: type to switch workspace. */
export function WorkspacePalette({
  current,
  workspaces,
  onSwitch,
  onClose,
}: {
  current: string;
  workspaces: Workspace[];
  onSwitch: (path: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const items = workspaces
    .map((w) => ({ w, s: Math.max(fuzzyScore(q, w.name), fuzzyScore(q, w.path) - 50) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.w);
  return (
    <Palette
      placeholder="Switch workspace…"
      query={q}
      setQuery={setQ}
      items={items}
      onPick={(w) => (w.path === current ? onClose() : onSwitch(w.path))}
      onClose={onClose}
      footer="↵ to switch · esc to close"
      render={(w) => (
        <div className="flex items-center gap-2">
          <span className="w-3.5 shrink-0">{w.path === current && <Check size={14} className="text-blue-500" />}</span>
          <span className="truncate text-[14px]">{w.name}</span>
          <span className="ml-auto truncate pl-3 text-[12px] text-neutral-400">{w.path}</span>
        </div>
      )}
    />
  );
}

/** Rename workspaces or remove them from the list (files are never touched). */
export function ManageWorkspaces({
  current,
  workspaces,
  onRename,
  onRemove,
  onClose,
}: {
  current: string;
  workspaces: Workspace[];
  onRename: (path: string, name: string) => void;
  onRemove: (path: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 dark:bg-black/50" onMouseDown={onClose}>
      <div onMouseDown={(e) => e.stopPropagation()} className="w-[480px] rounded-xl border border-black/10 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-neutral-800">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Workspaces</h2>
          <button onClick={onClose} className="rounded p-1 text-neutral-400 hover:bg-black/5 dark:hover:bg-white/10">
            <X size={16} />
          </button>
        </div>
        <p className="mb-3 text-[12px] text-neutral-500">Removing a workspace only takes it off this list. Its folder and notes stay on disk.</p>
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {workspaces.map((w) => (
            <div key={w.path} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <input
                  defaultValue={w.name}
                  onBlur={(e) => e.target.value.trim() !== w.name && onRename(w.path, e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  className="w-full rounded-md border border-black/10 bg-transparent px-2 py-1 text-[13px] outline-none focus:border-blue-500 dark:border-white/10"
                />
                <div className="truncate px-2 pt-0.5 text-[11px] text-neutral-400" title={w.path}>
                  {w.path}
                </div>
              </div>
              <button
                disabled={w.path === current}
                onClick={() => onRemove(w.path)}
                title={w.path === current ? "Switch to another workspace first" : "Remove from list"}
                className="self-start rounded-md p-1.5 text-neutral-400 hover:bg-red-500/10 hover:text-red-600 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-neutral-400"
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

import { ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { noteTitle } from "../lib/api";
import type { Pane } from "./layout";

type Props = {
  pane: Pane;
  focused: boolean;
  dirty: boolean;
  leftInset: boolean;
  onActivate: (tab: number) => void;
  onClose: (tab: number) => void;
  onNewTab: () => void;
  right?: ReactNode;
};

/** Obsidian-style tabs; the bar doubles as the window's drag region. */
export function TabBar({ pane, focused, dirty, leftInset, onActivate, onClose, onNewTab, right }: Props) {
  return (
    <div data-tauri-drag-region className={`flex h-11 shrink-0 items-end gap-0.5 pr-2 ${leftInset ? "pl-20" : "pl-2"}`}>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-end gap-0.5 overflow-hidden">
        {pane.tabs.map((t, i) => {
          const active = i === pane.active;
          return (
            <div
              key={`${i}:${t}`}
              title={t || "New tab"}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(i);
                } else if (e.button === 0) onActivate(i);
              }}
              className={`group relative flex h-8 min-w-0 max-w-[200px] flex-1 basis-0 items-center gap-1 rounded-t-md pl-3 pr-1 text-[12.5px] ${
                active
                  ? `bg-white dark:bg-neutral-900 ${focused ? "text-neutral-800 dark:text-neutral-100" : "text-neutral-500"}`
                  : "text-neutral-500 hover:bg-black/[.04] dark:hover:bg-white/[.04]"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{t ? noteTitle(t) : "New tab"}</span>
              {active && dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-400" title="Saving…" />}
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onClose(i)}
                className={`shrink-0 rounded p-0.5 hover:bg-black/[.08] dark:hover:bg-white/[.1] ${active ? "" : "opacity-0 group-hover:opacity-100"}`}
                title="Close tab (⌘W)"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
        <button onClick={onNewTab} title="New tab (⌘T)" className="mb-1.5 shrink-0 rounded p-1 text-neutral-400 hover:bg-black/[.05] dark:hover:bg-white/[.08]">
          <Plus size={14} />
        </button>
      </div>
      {right && <div className="mb-1 flex shrink-0 items-center gap-0.5 pl-2 text-neutral-500">{right}</div>}
    </div>
  );
}

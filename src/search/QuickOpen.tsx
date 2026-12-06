import { useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { Palette } from "../components/Palette";
import { fuzzyScore } from "../lib/fuzzy";
import { noteTitle } from "../lib/api";

/** ⌘P: fuzzy-match note titles (and folder paths). */
export function QuickOpen({ notes, root, onOpen, onClose }: { notes: string[]; root: string; onOpen: (p: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const rows = notes.map((p) => ({ p, title: noteTitle(p), rel: p.slice(root.length + 1).replace(/\.md$/i, "") }));
    if (!q.trim()) return rows.slice(0, 50);
    return rows
      .map((r) => {
        const t = fuzzyScore(q, r.title);
        // title matches rank above folder-path matches
        return { r, s: Math.max(t < 0 ? -1 : t + 100, fuzzyScore(q, r.rel)) };
      })
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((x) => x.r);
  }, [q, notes, root]);

  return (
    <Palette
      placeholder="Open a note…"
      query={q}
      setQuery={setQ}
      items={items}
      onPick={(r) => onOpen(r.p)}
      onClose={onClose}
      footer="↑↓ to move · ↵ to open · esc to close"
      render={(r) => (
        <div className="flex items-center gap-2">
          <FileText size={14} className="shrink-0 text-neutral-400" />
          <span className="truncate text-[14px]">{r.title}</span>
          {r.rel !== r.title && <span className="ml-auto truncate pl-3 text-[12px] text-neutral-400">{r.rel.slice(0, r.rel.lastIndexOf("/"))}</span>}
        </div>
      )}
    />
  );
}

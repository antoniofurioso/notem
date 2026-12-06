import { useEffect, useRef, useState } from "react";
import { Palette, Highlight } from "../components/Palette";
import { api, noteTitle, SearchHit } from "../lib/api";

export type Jump = { query: string; occurrence: number; nonce: number };

/** ⌘⇧F: full-text search in Rust; picking a hit opens the note at that match. */
export function SearchPanel({ root, onOpen, onClose }: { root: string; onOpen: (p: string, jump: Jump) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [ms, setMs] = useState<number | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const id = ++seq.current;
    if (!q.trim()) {
      setHits([]);
      setMs(null);
      return;
    }
    const t = window.setTimeout(async () => {
      const t0 = performance.now();
      const res = await api.search(q).catch(() => []);
      if (id === seq.current) {
        setHits(res);
        setMs(Math.round(performance.now() - t0));
      }
    }, 120);
    return () => window.clearTimeout(t);
  }, [q]);

  return (
    <Palette
      placeholder="Search in all notes…"
      query={q}
      setQuery={setQ}
      items={hits}
      empty={q.trim() ? "No matches" : "Type to search every note"}
      onPick={(h) => {
        // which match of the query in this file is it? (hits are sorted by line)
        const occurrence = hits.filter((x) => x.path === h.path && x.line < h.line).length;
        onOpen(h.path, { query: q.trim(), occurrence, nonce: Date.now() });
      }}
      onClose={onClose}
      footer={ms !== null ? `${hits.length}${hits.length >= 500 ? "+" : ""} results · ${ms} ms` : "↵ to open at the match"}
      render={(h) => (
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 text-[12px] text-neutral-400">
            <span className="truncate font-medium text-neutral-600 dark:text-neutral-300">{noteTitle(h.path)}</span>
            <span className="truncate">{h.path.slice(root.length + 1, h.path.lastIndexOf("/") + 1)}</span>
            <span className="ml-auto shrink-0">line {h.line}</span>
          </div>
          <div className="truncate text-[13px]">
            <Highlight text={h.snippet} q={q} />
          </div>
        </div>
      )}
    />
  );
}

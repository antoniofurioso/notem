import { useState } from "react";
import { ImportSummary } from "../lib/api";

export type ImportState = { phase: "running"; done: number; total: number } | { phase: "done"; summary: ImportSummary; root: string } | { phase: "error"; error: string };

export function ImportDialog({ state, onClose }: { state: ImportState; onClose: () => void }) {
  const [showWarnings, setShowWarnings] = useState(false);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 dark:bg-black/50">
      <div className="w-[460px] rounded-xl border border-black/10 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-neutral-800">
        <h2 className="mb-3 text-[15px] font-semibold">Import Notion export</h2>
        {state.phase === "running" && (
          <>
            <div className="mb-2 h-2 overflow-hidden rounded-full bg-black/[.06] dark:bg-white/[.08]">
              <div className="h-full bg-blue-500 transition-[width]" style={{ width: `${state.total ? (state.done / state.total) * 100 : 3}%` }} />
            </div>
            <div className="text-[12px] text-neutral-500">{state.total ? `${state.done} / ${state.total} files` : "Reading the zip…"}</div>
          </>
        )}
        {state.phase === "error" && <p className="text-[13px] text-red-600 dark:text-red-400">{state.error}</p>}
        {state.phase === "done" && (
          <>
            <p className="text-[14px]">
              Imported {state.summary.pages} page{state.summary.pages === 1 ? "" : "s"}, {state.summary.databases} database
              {state.summary.databases === 1 ? "" : "s"}, {state.summary.warnings.length} warning{state.summary.warnings.length === 1 ? "" : "s"}.
            </p>
            <p className="mt-1 truncate text-[12px] text-neutral-500" title={state.summary.dest}>
              Into {state.summary.dest.slice(state.root.length) || "/"}
              {state.summary.attachments ? ` · ${state.summary.attachments} attachments` : ""}
            </p>
            {state.summary.warnings.length > 0 && (
              <button onClick={() => setShowWarnings((v) => !v)} className="mt-2 text-[13px] text-blue-600 hover:underline dark:text-blue-400">
                {showWarnings ? "Hide warnings" : "View warnings"}
              </button>
            )}
            {showWarnings && (
              <div className="mt-2 max-h-48 select-text overflow-y-auto rounded-md bg-black/[.04] p-2 font-mono text-[11px] dark:bg-white/[.06]">
                {state.summary.warnings.map((w, i) => (
                  <div key={i} className="py-0.5">{w}</div>
                ))}
              </div>
            )}
          </>
        )}
        {state.phase !== "running" && (
          <div className="mt-4 flex justify-end">
            <button onClick={onClose} className="rounded-md bg-neutral-900 px-3 py-1.5 text-[13px] text-white dark:bg-white dark:text-neutral-900">
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

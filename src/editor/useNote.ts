import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, isWithin } from "../lib/api";

export type SaveStatus = "saved" | "dirty" | "saving" | { error: string };

const AUTOSAVE_MS = 500;

/**
 * Owns the open note: loading, debounced autosave and flushing before
 * anything that could move the file (rename, move, trash, switch).
 */
export function useNote() {
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<SaveStatus>("saved");

  const pending = useRef<{ path: string; content: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pathRef = useRef<string | null>(null);
  pathRef.current = path;

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    setStatus("saving");
    try {
      await api.writeNote(p.path, p.content);
      // only mark saved if nothing new was typed meanwhile
      if (!pending.current) setStatus("saved");
    } catch (e) {
      // keep it pending so the next flush retries
      if (!pending.current) pending.current = p;
      setStatus({ error: String(e) });
    }
  }, []);

  const change = useCallback(
    (text: string) => {
      setContent(text);
      if (!pathRef.current) return;
      pending.current = { path: pathRef.current, content: text };
      setStatus("dirty");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, AUTOSAVE_MS);
    },
    [flush],
  );

  const open = useCallback(
    async (p: string | null) => {
      await flush();
      if (!p) {
        setPath(null);
        setContent("");
        return;
      }
      const text = await api.readNote(p);
      setPath(p);
      setContent(text);
      setStatus("saved");
    },
    [flush],
  );

  /** Path of the open note (or a folder containing it) changed on disk. */
  const relocated = useCallback((from: string, to: string) => {
    const cur = pathRef.current;
    if (cur && isWithin(cur, from)) setPath(to + cur.slice(from.length));
  }, []);

  // Flush before the window closes.
  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(() => flush());
    return () => {
      unlisten.then((f) => f());
    };
  }, [flush]);

  return { path, content, status, change, open, flush, relocated };
}

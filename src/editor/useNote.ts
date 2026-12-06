import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, isWithin } from "../lib/api";

export type SaveStatus = "saved" | "dirty" | "saving" | { error: string };

/** The file changed (or vanished) on disk while it had unsaved edits here. */
export type Conflict = { kind: "changed"; disk: string } | { kind: "deleted" };

const AUTOSAVE_MS = 500;

/**
 * Owns the open note: loading, debounced autosave, flushing before anything
 * that could move the file (rename, move, trash, switch), and picking up
 * edits made by other apps without overwriting them.
 */
export function useNote() {
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** Bumped when content is replaced from disk, so the editor remounts. */
  const [version, setVersion] = useState(0);

  const pending = useRef<{ path: string; content: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pathRef = useRef<string | null>(null);
  pathRef.current = path;
  /** What we last read from / wrote to disk for the open note. */
  const lastDisk = useRef<string | null>(null);
  const conflictRef = useRef<Conflict | null>(null);
  conflictRef.current = conflict;

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    if (!p || conflictRef.current) return; // never overwrite an outside edit silently
    pending.current = null;
    setStatus("saving");
    try {
      await api.writeNote(p.path, p.content);
      if (p.path === pathRef.current) lastDisk.current = p.content;
      if (!pending.current) setStatus("saved");
    } catch (e) {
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
      setConflict(null);
      pending.current = null;
      if (!p) {
        setPath(null);
        setContent("");
        lastDisk.current = null;
        return;
      }
      const text = await api.readNote(p);
      lastDisk.current = text;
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

  const loadFromDisk = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    pending.current = null;
    lastDisk.current = text;
    setContent(text);
    setConflict(null);
    setStatus("saved");
    setVersion((v) => v + 1);
  }, []);

  /** The watcher saw the open note change. Reload it, or flag a conflict if we have unsaved edits. */
  const externalChange = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return;
    let disk: string;
    try {
      disk = await api.readNote(p);
    } catch {
      // gone (deleted or renamed elsewhere): keep the text, let the user decide
      setConflict({ kind: "deleted" });
      return;
    }
    if (p !== pathRef.current || disk === lastDisk.current) return; // our own write, or no real change
    const ours = pending.current?.content;
    if (ours === undefined || ours === disk) {
      loadFromDisk(disk);
    } else {
      window.clearTimeout(timer.current);
      setConflict({ kind: "changed", disk });
    }
  }, [loadFromDisk]);

  /** Conflict resolution. */
  const takeDiskVersion = useCallback(() => {
    if (conflictRef.current?.kind === "changed") loadFromDisk(conflictRef.current.disk);
  }, [loadFromDisk]);

  const keepMine = useCallback(async () => {
    const p = pathRef.current;
    if (!p) return;
    pending.current = { path: p, content: pending.current?.content ?? content };
    conflictRef.current = null;
    setConflict(null);
    await flush();
  }, [content, flush]);

  // Flush before the window closes.
  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(() => flush());
    return () => {
      unlisten.then((f) => f());
    };
  }, [flush]);

  return {
    path,
    content,
    status,
    conflict,
    version,
    change,
    open,
    flush,
    relocated,
    externalChange,
    takeDiskVersion,
    keepMine,
  };
}

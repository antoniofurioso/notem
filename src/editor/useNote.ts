import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

export type SaveStatus = "saved" | "dirty" | "saving" | { error: string };

/** The file changed (or vanished) on disk while it had unsaved edits here. */
export type Conflict = { kind: "changed"; disk: string } | { kind: "deleted" };

const AUTOSAVE_MS = 500;

/** Fired by the app when the watcher reports changes: `detail` = changed paths. */
export const VAULT_CHANGED_EVENT = "notem:vault-changed";

/** Every open note's flush, so the app can save all before rename/move/close. */
const flushers = new Set<() => Promise<void>>();
export const flushAllNotes = () => Promise.all([...flushers].map((f) => f())).then(() => {});

/**
 * One open note (one per pane): loads `path`, autosaves 500 ms after typing
 * stops, flushes on unmount / window close, and picks up edits made by other
 * apps without overwriting them.
 */
export function useNoteFile(path: string | null) {
  const [content, setContent] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** Bumped when content is replaced from disk, so the editor remounts. */
  const [version, setVersion] = useState(0);

  const pending = useRef<{ path: string; content: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /** What we last read from / wrote to disk. */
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
      lastDisk.current = p.content;
      if (!pending.current) setStatus("saved");
    } catch (e) {
      if (!pending.current) pending.current = p;
      setStatus({ error: String(e) });
    }
  }, []);

  // Load on mount / path change; flush the previous note first.
  useEffect(() => {
    let alive = true;
    setContent(null);
    setLoadError(null);
    setConflict(null);
    setStatus("saved");
    if (!path) return;
    api
      .readNote(path)
      .then((text) => {
        if (!alive) return;
        lastDisk.current = text;
        setContent(text);
      })
      .catch((e) => alive && setLoadError(String(e)));
    return () => {
      alive = false;
      void flush();
    };
  }, [path, flush]);

  const change = useCallback(
    (text: string) => {
      setContent(text);
      if (!path) return;
      pending.current = { path, content: text };
      setStatus("dirty");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, AUTOSAVE_MS);
    },
    [path, flush],
  );

  const loadFromDisk = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    pending.current = null;
    lastDisk.current = text;
    setContent(text);
    setConflict(null);
    setStatus("saved");
    setVersion((v) => v + 1);
  }, []);

  /** The file may have changed on disk: reload, or flag a conflict if we have unsaved edits. */
  const externalChange = useCallback(async () => {
    if (!path) return;
    let disk: string;
    try {
      disk = await api.readNote(path);
    } catch {
      setConflict({ kind: "deleted" });
      return;
    }
    if (disk === lastDisk.current) return; // our own write, or no real change
    const ours = pending.current?.content;
    if (ours === undefined || ours === disk) loadFromDisk(disk);
    else {
      window.clearTimeout(timer.current);
      setConflict({ kind: "changed", disk });
    }
  }, [path, loadFromDisk]);

  // React to watcher events for this file (or a full rescan of the folder).
  useEffect(() => {
    if (!path) return;
    const on = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (paths.some((p) => p === path || path.startsWith(p + "/"))) externalChange();
    };
    window.addEventListener(VAULT_CHANGED_EVENT, on);
    return () => window.removeEventListener(VAULT_CHANGED_EVENT, on);
  }, [path, externalChange]);

  const takeDiskVersion = useCallback(() => {
    if (conflictRef.current?.kind === "changed") loadFromDisk(conflictRef.current.disk);
  }, [loadFromDisk]);

  const keepMine = useCallback(async () => {
    if (!path || content === null) return;
    pending.current = { path, content: pending.current?.content ?? content };
    conflictRef.current = null;
    setConflict(null);
    await flush();
  }, [path, content, flush]);

  useEffect(() => {
    flushers.add(flush);
    return () => {
      flushers.delete(flush);
    };
  }, [flush]);

  return { content, loadError, status, conflict, version, change, flush, takeDiskVersion, keepMine };
}

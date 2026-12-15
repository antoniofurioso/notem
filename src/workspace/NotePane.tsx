import { Editor } from "@tiptap/react";
import { useEffect } from "react";
import { NoteEditor } from "../editor/NoteEditor";
import { PlainEditor } from "../editor/PlainEditor";
import { SaveStatus, useNoteFile } from "../editor/useNote";
import type { NoteRef } from "../editor/slash";
import type { Jump } from "../search/SearchPanel";

export type LinkHandlers = {
  notes: NoteRef[];
  linkExists: (target: string, from: string) => boolean;
  openLink: (target: string, from: string, newTab: boolean) => void;
  openHref: (href: string, from: string, newTab: boolean) => void;
  root: string | null;
  paths: string[];
  openPath: (path: string, newTab: boolean) => void;
  openUrl: (url: string) => void;
  embedSrc: (target: string, from: string) => string | null;
};

type Props = {
  path: string;
  sourceMode: boolean;
  jump: Jump | null;
  links: LinkHandlers;
  onEditor: (e: Editor | null) => void;
  onStatus: (s: SaveStatus) => void;
  wide: boolean;
  onToggleWide: () => void;
};

/** One open note inside a pane: editor (or Markdown source), autosave and conflict banner. */
export function NotePane({ path, sourceMode, jump, links, onEditor, onStatus, wide, onToggleWide }: Props) {
  const col = wide ? "max-w-none" : "max-w-[720px]";
  const note = useNoteFile(path);

  useEffect(() => onStatus(note.status), [note.status, onStatus]);

  if (note.loadError)
    return <div className="flex h-full items-center justify-center px-8 text-center text-sm text-neutral-400">Couldn't open this note: {note.loadError}</div>;
  if (note.content === null) return null;

  return (
    <>
      {note.conflict && (
        <div className={`sticky top-0 z-10 mx-auto flex w-full ${col} items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2 text-[13px] dark:bg-amber-950`}>
          <span className="flex-1">
            {note.conflict.kind === "changed"
              ? "This note was changed by another app while you had unsaved edits."
              : "This note was moved or deleted outside Notem."}
          </span>
          {note.conflict.kind === "changed" && (
            <button onClick={note.takeDiskVersion} className="rounded-md px-2 py-1 hover:bg-black/[.06] dark:hover:bg-white/[.08]">
              Load theirs
            </button>
          )}
          <button onClick={note.keepMine} className="rounded-md bg-amber-600 px-2 py-1 text-white">
            {note.conflict.kind === "changed" ? "Keep mine" : "Save it again"}
          </button>
        </div>
      )}
      {sourceMode ? (
        <div className={`mx-auto h-full ${col} px-[clamp(20px,6%,48px)] pb-8`}>
          <PlainEditor key={note.version} path={path} value={note.content} onChange={note.change} />
        </div>
      ) : (
        <div className={`mx-auto ${col} px-[clamp(20px,6%,48px)] pt-6`}>
          <NoteEditor
            key={note.version}
            path={path}
            value={note.content}
            onChange={note.change}
            notes={links.notes}
            linkExists={(t) => links.linkExists(t, path)}
            openLink={(t, nt) => links.openLink(t, path, nt)}
            openHref={(h, nt) => links.openHref(h, path, nt)}
            embedSrc={(t) => links.embedSrc(t, path)}
            jumpTo={jump}
            onEditor={onEditor}
            ctx={{ path, root: links.root, paths: links.paths, open: links.openPath, openUrl: links.openUrl, wide, toggleWide: onToggleWide }}
          />
        </div>
      )}
    </>
  );
}

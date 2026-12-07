import { Editor, EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, message } from "@tauri-apps/plugin-dialog";
import { ChevronRight, Plus, X } from "lucide-react";
import { PropValue, readProps, setProp } from "../lib/frontmatter";
import { inferType, isEmpty } from "../database/model";
import { CellEditor, ValueView } from "../database/cells";
import { editorExtensions } from "./extensions";
import { NEW_DATABASE_EVENT, NoteRef, PICK_IMAGE_EVENT, SlashCommand, WikiSuggest } from "./slash";
import { NoteContext, NoteCtx } from "./NoteContext";
import { ObsidianSyntax } from "./obsidian";
import type { Jump } from "../search/SearchPanel";
import { SelectionToolbar, TableToolbar } from "./Toolbars";
import { api, noteTitle, parentDir } from "../lib/api";
import { finalizeBody, frontmatterLines, splitFrontmatter } from "./markdown";

type Props = {
  path: string;
  value: string;
  onChange: (raw: string) => void;
  /** All notes, for [[ suggestions. */
  notes: NoteRef[];
  linkExists: (target: string) => boolean;
  openLink: (target: string, newTab: boolean) => void;
  openHref: (href: string, newTab: boolean) => void;
  embedSrc: (target: string) => string | null;
  /** Reports the live editor (for the outline). */
  onEditor?: (editor: Editor | null) => void;
  /** For blocks that need the app (database views). */
  ctx: NoteCtx;
  /** Search hit to select and scroll to after opening. */
  jumpTo?: Jump | null;
};

const IMAGE_EXTS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "heic", "tiff"];

/** Save image files into the note's attachments/ and insert them at `pos` (or the cursor). */
async function insertImageFiles(editor: Editor, notePath: string, files: File[], pos?: number) {
  for (const file of files) {
    try {
      const ext = file.type.split("/")[1]?.replace("jpeg", "jpg").replace("svg+xml", "svg") || "png";
      const name = file.name && file.name !== "image.png" ? file.name : `Pasted image ${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${ext}`;
      const rel = await api.saveAttachment(notePath, name, new Uint8Array(await file.arrayBuffer()));
      const node = { type: "image", attrs: { src: rel, alt: "" } };
      if (pos !== undefined) editor.chain().focus().insertContentAt(pos, node).run();
      else editor.chain().focus().insertContent(node).run();
    } catch (e) {
      message(String(e), { title: "Couldn't add image", kind: "error" });
    }
  }
}

const imageFiles = (list: FileList | null | undefined) => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/**
 * WYSIWYG Markdown editor. Mount with `key={path}` so each note gets a fresh
 * editor (and undo history). The file is only rewritten after a real edit,
 * so opening a note never changes it on disk.
 */
export function NoteEditor({ path, value, onChange, notes, linkExists, openLink, openHref, embedSrc, jumpTo, onEditor, ctx }: Props) {
  const live = useRef({ notes, linkExists, openLink, openHref, embedSrc });
  live.current = { notes, linkExists, openLink, openHref, embedSrc };
  const initial = useMemo(() => splitFrontmatter(value), []); // eslint-disable-line react-hooks/exhaustive-deps
  // frontmatter and body are saved separately: editing a property never re-serializes the body
  const [frontmatter, setFrontmatter] = useState(initial.frontmatter);
  const fmRef = useRef(initial.frontmatter);
  const bodyRef = useRef(initial.body);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      ...editorExtensions(parentDir(path)),
      SlashCommand,
      WikiSuggest.configure({ getNotes: () => live.current.notes }),
      ObsidianSyntax.configure({
        exists: (t) => live.current.linkExists(t),
        open: (t, nt) => live.current.openLink(t, nt),
        openHref: (h, nt) => live.current.openHref(h, nt),
        embedSrc: (t) => live.current.embedSrc(t),
      }),
    ],
    content: initial.body,
    contentType: "markdown",
    autofocus: jumpTo ? false : "start",
    editorProps: {
      attributes: { class: "notem-prose", spellcheck: "true" },
      handlePaste: (view, event) => {
        const files = imageFiles(event.clipboardData?.files);
        if (!files.length || !editorRef.current) return false;
        event.preventDefault();
        insertImageFiles(editorRef.current, path, files);
        void view;
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = imageFiles((event as DragEvent).dataTransfer?.files);
        if (moved || !files.length || !editorRef.current) return false;
        event.preventDefault();
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        insertImageFiles(editorRef.current, path, files, at?.pos);
        return true;
      },
    },
    onUpdate: ({ editor, transaction }) => {
      if (!transaction.docChanged) return;
      bodyRef.current = finalizeBody(editor.getMarkdown(), initial.body);
      onChangeRef.current(fmRef.current + bodyRef.current);
    },
  });

  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  const onEditorRef = useRef(onEditor);
  onEditorRef.current = onEditor;
  useEffect(() => {
    onEditorRef.current?.(editor);
    return () => onEditorRef.current?.(null);
  }, [editor]);

  // Redraw link decorations when the note list changes (missing ↔ existing).
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta("notem:relink", true));
  }, [editor, notes]);

  // Jump to a search hit: the n-th text block that contains the query.
  useEffect(() => {
    if (!editor || !jumpTo) return;
    const needle = jumpTo.query.toLowerCase();
    const found: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock) {
        const i = node.textContent.toLowerCase().indexOf(needle);
        if (i >= 0) found.push(pos + 1 + i);
        return false;
      }
      return true;
    });
    if (!found.length) return;
    const from = found[Math.min(jumpTo.occurrence, found.length - 1)];
    // after mount/focus settle; textContent offsets ignore inline atoms (fine for text blocks)
    const id = requestAnimationFrame(() =>
      editor.chain().focus().setTextSelection({ from, to: from + needle.length }).scrollIntoView().run(),
    );
    return () => cancelAnimationFrame(id);
  }, [editor, jumpTo]);

  // "/" → Image: pick files and copy them into attachments/.
  useEffect(() => {
    const pick = async (ev: Event) => {
      if ((ev as CustomEvent).detail !== editor) return; // only the editor the user typed in (split view)
      const picked = await openDialog({
        multiple: true,
        title: "Insert image",
        filters: [{ name: "Images", extensions: IMAGE_EXTS }],
      });
      const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
      for (const src of list) {
        try {
          const rel = await api.importAttachment(path, src);
          editor?.chain().focus().insertContent({ type: "image", attrs: { src: rel, alt: "" } }).run();
        } catch (e) {
          message(String(e), { title: "Couldn't add image", kind: "error" });
        }
      }
    };
    window.addEventListener(PICK_IMAGE_EVENT, pick);
    return () => window.removeEventListener(PICK_IMAGE_EVENT, pick);
  }, [editor, path]);

  // "/" → Database: a new folder next to the note holds the rows.
  useEffect(() => {
    const create = async (ev: Event) => {
      if ((ev as CustomEvent).detail !== editor) return; // only the editor the user typed in (split view)
      try {
        const dir = await api.createFolder(parentDir(path), "Untitled database");
        const source = dir.slice(parentDir(path).length + 1);
        editor
          ?.chain()
          .focus()
          .insertContent({ type: "notemDatabase", attrs: { config: `source: ${JSON.stringify(source)}\nview: table` } })
          .run();
      } catch (e) {
        message(String(e), { title: "Couldn't create the database", kind: "error" });
      }
    };
    window.addEventListener(NEW_DATABASE_EVENT, create);
    return () => window.removeEventListener(NEW_DATABASE_EVENT, create);
  }, [editor, path]);


  return (
    <div className="pb-[40vh]">
      {frontmatter && (
        <Properties
          frontmatter={frontmatter}
          ctx={ctx}
          onChange={(fm) => {
            fmRef.current = fm;
            setFrontmatter(fm);
            onChangeRef.current(fm + bodyRef.current);
          }}
        />
      )}
      <NoteContext.Provider value={ctx}>
        <EditorContent editor={editor} />
        {editor && <SelectionToolbar editor={editor} />}
        {editor && <TableToolbar editor={editor} />}
      </NoteContext.Provider>
    </div>
  );
}

/** Notion-style property list for the note's YAML frontmatter. Edits change only the touched key. */
function Properties({ frontmatter, ctx, onChange }: { frontmatter: string; ctx: NoteCtx; onChange: (fm: string) => void }) {
  const { props, error } = useMemo(() => readProps(frontmatter + "\n"), [frontmatter]);
  const keys = Object.keys(props);
  const [open, setOpen] = useState(keys.length <= 8);
  const [editing, setEditing] = useState<{ key: string; el: HTMLElement } | null>(null);
  const [adding, setAdding] = useState(false);
  const titleToPath = useMemo(() => new Map(ctx.paths.map((p) => [noteTitle(p).toLowerCase(), p])), [ctx.paths]);

  const set = (key: string, v: PropValue | undefined) => onChange(setProp(frontmatter, key, v));

  if (error)
    return (
      <div className="mb-4 rounded-md border border-amber-500/30 px-3 py-2 font-mono text-[12px] text-neutral-500">
        <div className="mb-1 font-sans text-amber-600">Properties (YAML couldn't be read, shown as-is)</div>
        {frontmatterLines(frontmatter).map((l, i) => (
          <div key={i} className="whitespace-pre-wrap">{l}</div>
        ))}
      </div>
    );

  return (
    <div className="mb-4 text-[14px]">
      <button onClick={() => setOpen((o) => !o)} className="mb-1 flex items-center gap-1 rounded px-1 py-0.5 text-[13px] text-neutral-500 hover:bg-black/[.04] dark:hover:bg-white/[.06]">
        <ChevronRight size={14} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        Properties <span className="text-neutral-400">{keys.length}</span>
      </button>
      {open && (
        <div className="space-y-0.5">
          {keys.map((k) => {
            const type = inferType([props[k]]);
            return (
              <div key={k} className="group flex items-start gap-2">
                <div className="flex w-40 shrink-0 items-center gap-1.5 truncate rounded px-1.5 py-1 text-[13px] text-neutral-500" title={k}>
                  {k}
                </div>
                <div onClick={(e) => type !== "checkbox" && setEditing({ key: k, el: e.currentTarget })} className="relative min-h-[30px] min-w-0 flex-1 cursor-text rounded px-1.5 py-1 hover:bg-black/[.03] dark:hover:bg-white/[.04]">
                  <div className="flex min-h-[22px] items-center">
                    {isEmpty(props[k]) ? (
                      <span className="text-neutral-400">Empty</span>
                    ) : (
                      <ValueView
                        type={type}
                        value={props[k]}
                        wrap
                        resolveTitle={(n) => titleToPath.get(n.trim().toLowerCase()) ?? null}
                        openPath={ctx.open}
                        openUrl={ctx.openUrl}
                        onToggle={() => set(k, !(props[k] === true))}
                      />
                    )}
                  </div>
                  {editing?.key === k && (
                    <CellEditor
                      type={type}
                      value={props[k]}
                      anchor={editing.el}
                      options={[]}
                      onCancel={() => setEditing(null)}
                      onCommit={(v) => {
                        setEditing(null);
                        set(k, v ?? "");
                      }}
                    />
                  )}
                </div>
                <button
                  onClick={() => set(k, undefined)}
                  title="Remove property"
                  className="mt-1 rounded p-1 text-neutral-400 opacity-0 hover:bg-black/[.05] group-hover:opacity-100 dark:hover:bg-white/[.07]"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
          {adding ? (
            <input
              autoFocus
              placeholder="Property name, then Enter"
              onBlur={() => setAdding(false)}
              onKeyDown={(e) => {
                e.stopPropagation();
                const name = (e.target as HTMLInputElement).value.trim();
                if (e.key === "Enter" && name && !(name in props)) {
                  set(name, "");
                  setAdding(false);
                }
                if (e.key === "Escape") setAdding(false);
              }}
              className="ml-1.5 w-56 rounded bg-black/[.04] px-1.5 py-1 text-[13px] outline-none dark:bg-white/[.06]"
            />
          ) : (
            <button onClick={() => setAdding(true)} className="flex items-center gap-1 rounded px-1.5 py-1 text-[13px] text-neutral-400 hover:bg-black/[.04] dark:hover:bg-white/[.06]">
              <Plus size={13} /> Add a property
            </button>
          )}
        </div>
      )}
      <div className="mt-2 h-px bg-black/[.06] dark:bg-white/[.08]" />
    </div>
  );
}

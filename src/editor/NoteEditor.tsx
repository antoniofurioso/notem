import { Editor, EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, message } from "@tauri-apps/plugin-dialog";
import { ChevronRight } from "lucide-react";
import { editorExtensions } from "./extensions";
import { NoteRef, PICK_IMAGE_EVENT, SlashCommand, WikiSuggest } from "./slash";
import { ObsidianSyntax } from "./obsidian";
import type { Jump } from "../search/SearchPanel";
import { SelectionToolbar, TableToolbar } from "./Toolbars";
import { api, parentDir } from "../lib/api";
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
  /** Reports the live editor (for the outline). */
  onEditor?: (editor: Editor | null) => void;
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
export function NoteEditor({ path, value, onChange, notes, linkExists, openLink, openHref, jumpTo, onEditor }: Props) {
  const live = useRef({ notes, linkExists, openLink, openHref });
  live.current = { notes, linkExists, openLink, openHref };
  const initial = useMemo(() => splitFrontmatter(value), []); // eslint-disable-line react-hooks/exhaustive-deps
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
      const body = finalizeBody(editor.getMarkdown(), initial.body);
      onChangeRef.current(initial.frontmatter + body);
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
    const pick = async () => {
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

  return (
    <div className="pb-[40vh]">
      {initial.frontmatter && <Properties frontmatter={initial.frontmatter} />}
      <EditorContent editor={editor} />
      {editor && <SelectionToolbar editor={editor} />}
      {editor && <TableToolbar editor={editor} />}
    </div>
  );
}

function Properties({ frontmatter }: { frontmatter: string }) {
  const [open, setOpen] = useState(false);
  const lines = frontmatterLines(frontmatter);
  return (
    <div className="mb-4 text-[13px] text-neutral-500">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-black/[.04] dark:hover:bg-white/[.06]">
        <ChevronRight size={14} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        Properties
      </button>
      {open && (
        <div className="mt-1 select-text rounded-md border border-black/[.06] px-3 py-2 font-mono text-[12px] dark:border-white/[.08]">
          {lines.map((l, i) => (
            <div key={i} className="whitespace-pre-wrap">{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}

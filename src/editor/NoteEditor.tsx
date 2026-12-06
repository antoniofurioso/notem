import { EditorContent, useEditor } from "@tiptap/react";
import { useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { editorExtensions } from "./extensions";
import { SlashCommand } from "./slash";
import { finalizeBody, frontmatterLines, splitFrontmatter } from "./markdown";

type Props = { value: string; onChange: (raw: string) => void };

/**
 * WYSIWYG Markdown editor. Mount with `key={path}` so each note gets a fresh
 * editor (and undo history). The file is only rewritten after a real edit,
 * so opening a note never changes it on disk.
 */
export function NoteEditor({ value, onChange }: Props) {
  const initial = useMemo(() => splitFrontmatter(value), []); // eslint-disable-line react-hooks/exhaustive-deps
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [...editorExtensions(), SlashCommand],
    content: initial.body,
    contentType: "markdown",
    autofocus: "start",
    editorProps: { attributes: { class: "notem-prose", spellcheck: "true" } },
    onUpdate: ({ editor, transaction }) => {
      if (!transaction.docChanged) return;
      const body = finalizeBody(editor.getMarkdown(), initial.body);
      onChangeRef.current(initial.frontmatter + body);
    },
  });

  return (
    <div className="pb-[40vh]">
      {initial.frontmatter && <Properties frontmatter={initial.frontmatter} />}
      <EditorContent editor={editor} />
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

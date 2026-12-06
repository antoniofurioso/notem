import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Extension, mergeAttributes, type AnyExtension } from "@tiptap/core";
import { TableKit } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { convertFileSrc } from "@tauri-apps/api/core";
import { installMinimalEscaping } from "./escape";
import { CodeBlockWithDatabase, DatabaseNode } from "./DatabaseBlock";

installMinimalEscaping();

/** Turn a Markdown image target (relative to the note) into a URL the webview can load. */
export function resolveImageSrc(src: string, baseDir: string): string {
  if (!src || /^(https?:|data:|blob:|asset:|tauri:)/i.test(src) || !baseDir) return src;
  let rel = src;
  try {
    rel = decodeURI(src);
  } catch {
    /* keep as-is */
  }
  const abs = rel.startsWith("/") ? rel : `${baseDir}/${rel.replace(/^\.\//, "")}`;
  try {
    return convertFileSrc(abs);
  } catch {
    return src; // not running inside Tauri (tests)
  }
}

/** Image whose `src` stays relative in Markdown but renders through the asset protocol. */
const NoteImage = Image.extend<{ baseDir: string } & Record<string, any>>({
  addOptions() {
    return { ...this.parent?.(), baseDir: "" };
  },
  renderHTML({ HTMLAttributes }) {
    const src = resolveImageSrc(HTMLAttributes.src ?? "", this.options.baseDir);
    return ["img", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, { src })];
  },
});

/** Notion behaviour: Enter on an empty line inside a quote leaves the quote. */
const QuoteExit = Extension.create({
  name: "quoteExit",
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parent.content.size !== 0 || $from.parent.type.name !== "paragraph") return false;
        if ($from.depth < 2 || $from.node(-1).type.name !== "blockquote") return false;
        return editor.commands.lift("blockquote");
      },
    };
  },
});

/** Schema + Markdown support shared by the app editor and the tests. */
export function baseExtensions(baseDir = ""): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false, // no Markdown equivalent
      codeBlock: false, // replaced below (also turns ```notem-database into database views)
      link: { openOnClick: false, autolink: true },
    }),
    CodeBlockWithDatabase,
    DatabaseNode,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false, cellMinWidth: 110 } }),
    NoteImage.configure({ baseDir, inline: false, allowBase64: false }),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
  ];
}

export function editorExtensions(baseDir: string): AnyExtension[] {
  return [
    ...baseExtensions(baseDir),
    QuoteExit,
    Placeholder.configure({
      placeholder: ({ node }) =>
        node.type.name === "heading" ? `Heading ${node.attrs.level}` : "Type '/' for commands",
      showOnlyCurrent: true,
    }),
  ];
}

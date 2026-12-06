import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { Extension, type AnyExtension } from "@tiptap/core";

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
export function baseExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false, // no Markdown equivalent
      link: { openOnClick: false, autolink: true },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Markdown.configure({ indentation: { style: "space", size: 2 } }),
  ];
}

export function editorExtensions(): AnyExtension[] {
  return [
    ...baseExtensions(),
    QuoteExit,
    Placeholder.configure({
      placeholder: ({ node }) =>
        node.type.name === "heading" ? `Heading ${node.attrs.level}` : "Type '/' for commands",
      showOnlyCurrent: true,
    }),
  ];
}

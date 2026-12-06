import { Node, mergeAttributes } from "@tiptap/core";
import CodeBlock from "@tiptap/extension-code-block";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { DatabaseView } from "../database/DatabaseView";

export const DB_LANG = "notem-database";

/** Code blocks, except ```notem-database fences, which become database blocks. */
export const CodeBlockWithDatabase = CodeBlock.extend({
  parseMarkdown: (token: any, helpers: any) => {
    if (!String(token.raw ?? "").startsWith("```") && !String(token.raw ?? "").startsWith("~~~") && token.codeBlockStyle !== "indented") return [];
    if (token.lang === DB_LANG) return helpers.createNode("notemDatabase", { config: token.text ?? "" });
    return helpers.createNode("codeBlock", { language: token.lang || null }, token.text ? [helpers.createTextNode(token.text)] : []);
  },
});

function DatabaseNodeView({ node, updateAttributes, selected }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper className={`notem-db my-3 ${selected ? "ring-2 ring-blue-500/40 rounded-lg" : ""}`} contentEditable={false}>
      <DatabaseView configText={node.attrs.config as string} onConfigText={(config) => updateAttributes({ config })} />
    </NodeViewWrapper>
  );
}

/**
 * A database view: rows are the notes in a folder, columns their frontmatter.
 * Saved in Markdown as a ```notem-database fenced block holding only the view settings.
 */
export const DatabaseNode = Node.create({
  name: "notemDatabase",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false, // cards inside the view are draggable; the block isn't
  addAttributes() {
    return { config: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "div[data-notem-database]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-notem-database": "" })];
  },
  renderMarkdown: (node: any) => "```" + DB_LANG + "\n" + String(node.attrs?.config ?? "").replace(/\n+$/, "") + "\n```",
  addNodeView() {
    return ReactNodeViewRenderer(DatabaseNodeView);
  },
});

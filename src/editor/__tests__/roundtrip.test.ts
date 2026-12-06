// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { baseExtensions } from "../extensions";
import { finalizeBody, joinFrontmatter, splitFrontmatter, tidy } from "../markdown";

const mk = (body: string, onUpdate = () => {}) =>
  new Editor({ extensions: baseExtensions(), content: body, contentType: "markdown", onUpdate } as any);

/** What NoteEditor would write after an edit. */
const save = (raw: string, ed: Editor) => {
  const { frontmatter, body } = splitFrontmatter(raw);
  return joinFrontmatter(frontmatter, finalizeBody(ed.getMarkdown(), body));
};

describe("frontmatter", () => {
  it("splits and rejoins byte-for-byte", () => {
    const cases = [
      "---\ntitle: Hi\ntags: [a, b]\n---\n# Body\n",
      "---\r\nweird:   spacing  \r\n---\r\nbody",
      "no frontmatter\n",
      "---\nonly: fm\n---",
      "",
    ];
    for (const raw of cases) {
      const { frontmatter, body } = splitFrontmatter(raw);
      expect(joinFrontmatter(frontmatter, body)).toBe(raw);
    }
  });
});

describe("open without edits", () => {
  it("never emits an update, so the file is never rewritten", () => {
    const spy = vi.fn();
    const ed = mk("# Title\n\n* star bullet\n\n__bold__ text\n", spy);
    expect(spy).not.toHaveBeenCalled();
    ed.destroy();
  });
});

describe("markdown round-trip (canonical style is stable)", () => {
  const canonical = [
    "---\ntitle: Test\n---\n# Heading 1\n\nSome **bold**, *italic*, ~~strike~~ and `code` with a [link](https://example.com).\n",
    "## Heading 2\n\n### Heading 3\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n",
    "- [ ] todo\n- [x] done\n",
    "> A quote\n\n---\n\n```js\nconst x = 1;\n```\n",
    "![](attachments/pic.png)\n",
    "| Name  | Qty |\n| ----- | --- |\n| Apple | 3   |\n| Pear  | 10  |\n",
  ];
  for (const raw of canonical) {
    it(JSON.stringify(raw.slice(0, 30)), () => {
      const { body } = splitFrontmatter(raw);
      const ed = mk(body);
      expect(save(raw, ed)).toBe(raw);
      ed.destroy();
    });
  }
});

describe("finalizeBody", () => {
  it("mirrors the original trailing newlines", () => {
    expect(finalizeBody("a\n\n", "x")).toBe("a");
    expect(finalizeBody("a", "x\n")).toBe("a\n");
    expect(finalizeBody("a", "")).toBe("a\n");
    expect(finalizeBody("", "")).toBe("");
  });
});

describe("tidy", () => {
  it("drops empty-paragraph placeholders but keeps code", () => {
    expect(tidy("a\n\n\n\n&nbsp;\n\nb\n")).toBe("a\n\nb\n");
    expect(tidy("```\n&nbsp;\n\n\n\nx\n```\n")).toBe("```\n&nbsp;\n\n\n\nx\n```\n");
  });
  it("editor with empty paragraphs saves clean markdown", () => {
    const ed = mk("a");
    ed.commands.setContent({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "a" }] },
      { type: "paragraph" }, { type: "paragraph" },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "b" }] },
    ] });
    expect(finalizeBody(ed.getMarkdown(), "x\n")).toBe("a\n\n## b\n");
    ed.destroy();
  });
});

describe("table insert", () => {
  it("serializes a new table as GFM", () => {
    const ed = mk("");
    ed.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    const md = finalizeBody(ed.getMarkdown(), "");
    expect(md).toMatch(/^\|.*\|\n\| *-+ *\| *-+ *\|\n\|.*\|\n$/);
    ed.destroy();
  });
});

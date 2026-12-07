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
    "See [[My Note]] and [[Folder/Other|alias]], snake_case, a < b & c, [x] and 5 * 3.\n",
    "> [!note]\n> Body text\n",
    "# Tasks\n\n```notem-database\nsource: Tasks\nview: board\ncolumns: [Status, Due]\n```\n\nAfter.\n",
    "```js\nconst db = 1;\n```\n",
    "> [!warning] Title\n>\n> Body\n",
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

import { minimalEscape } from "../escape";
import { resolveHref, resolveWikilink } from "../obsidian";
import { fuzzyScore } from "../../lib/fuzzy";

describe("minimalEscape", () => {
  it("leaves Obsidian syntax and intraword underscores alone", () => {
    expect(minimalEscape("[[Note]] [!tip] snake_case a < b")).toBe("[[Note]] [!tip] snake_case a < b");
  });
  it("escapes what would change meaning", () => {
    expect(minimalEscape("_x_ *y* `z` ~~s~~ [a](b) <div> &amp;")).toBe("\\_x\\_ \\*y\\* \\`z\\` \\~\\~s\\~\\~ [a\\](b) &lt;div> &amp;amp;");
  });
  it("typed specials survive a save/load cycle", () => {
    const ed = mk("");
    const text = "* not a bullet _x_ *y* `z` [a](b) <div> &amp; C:\\path\\* 5 * 3";
    ed.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const again = mk(ed.getMarkdown());
    expect(again.getText()).toBe(text);
    ed.destroy();
    again.destroy();
  });
});

describe("resolveWikilink", () => {
  const root = "/v";
  const notes = ["/v/A.md", "/v/sub/A.md", "/v/sub/B.md", "/v/deep/x/Long name.md"];
  it("prefers exact path, then same folder, then shortest", () => {
    expect(resolveWikilink("sub/A", notes, "/v/A.md", root)).toBe("/v/sub/A.md");
    expect(resolveWikilink("A", notes, "/v/sub/B.md", root)).toBe("/v/sub/A.md");
    expect(resolveWikilink("A", notes, "/v/deep/x/Long name.md", root)).toBe("/v/A.md");
    expect(resolveWikilink("long NAME", notes, "/v/A.md", root)).toBe("/v/deep/x/Long name.md");
    expect(resolveWikilink("B.md", notes, "/v/A.md", root)).toBe("/v/sub/B.md");
    expect(resolveWikilink("Nope", notes, "/v/A.md", root)).toBeNull();
  });
});

describe("fuzzyScore", () => {
  it("ranks prefix/substring above scattered matches", () => {
    expect(fuzzyScore("meet", "Meeting notes")).toBeGreaterThan(fuzzyScore("meet", "My extra entry text"));
    expect(fuzzyScore("mtn", "Meeting notes")).toBeGreaterThan(-1);
    expect(fuzzyScore("zz", "Meeting")).toBe(-1);
  });
});

describe("resolveHref", () => {
  const root = "/v";
  const notes = ["/v/Home.md", "/v/Home/Projects.md", "/v/Home/Tasks/Write spec.md", "/v/My Page (1).md"];
  it("resolves relative, encoded and root links", () => {
    expect(resolveHref("Home/Projects.md", "/v/Home.md", root, notes)).toEqual({ kind: "note", path: "/v/Home/Projects.md" });
    expect(resolveHref("Tasks/Write%20spec.md", "/v/Home/Projects.md", root, notes)).toEqual({ kind: "note", path: "/v/Home/Tasks/Write spec.md" });
    expect(resolveHref("../Home.md#top", "/v/Home/Projects.md", root, notes)).toEqual({ kind: "note", path: "/v/Home.md" });
    expect(resolveHref("/My%20Page%20%281%29.md", "/v/Home/Projects.md", root, notes)).toEqual({ kind: "note", path: "/v/My Page (1).md" });
    expect(resolveHref("Home/projects", "/v/Home.md", root, notes)).toEqual({ kind: "note", path: "/v/Home/Projects.md" });
  });
  it("web, anchors, escapes", () => {
    expect(resolveHref("https://notion.so", "/v/Home.md", root, notes)).toEqual({ kind: "web", url: "https://notion.so" });
    expect(resolveHref("#heading", "/v/Home.md", root, notes)).toBeNull();
    expect(resolveHref("../../etc/passwd", "/v/Home.md", root, notes)).toBeNull();
    expect(resolveHref("file:///etc", "/v/Home.md", root, notes)).toBeNull();
    expect(resolveHref("Home/pic.png", "/v/Home.md", root, notes)).toEqual({ kind: "file", path: "/v/Home/pic.png" });
  });
});

import { tableAsDatabase } from "../Toolbars";

describe("tableAsDatabase", () => {
  const paths = ["/v/Home.md", "/v/Home/Tasks/Write spec.md", "/v/Home/Tasks/Ship it.md", "/v/Other/X.md"];
  const tableOf = (md: string) => {
    const ed = mk(md);
    let t: any = null;
    ed.state.doc.descendants((n) => {
      if (n.type.name === "table") t = n;
      return !t;
    });
    ed.destroy();
    return t;
  };
  it("table whose first column links into one folder → config", () => {
    const t = tableOf("| Name | Status |\n| --- | --- |\n| [Write spec](Home/Tasks/Write%20spec.md) | Done |\n| [Ship it](Home/Tasks/Ship%20it.md) | Todo |\n");
    expect(tableAsDatabase(t, "/v/Home.md", "/v", paths)).toBe('source: "Home/Tasks"\ntitle: "Name"\ncolumns: ["Status"]\nview: table');
  });
  it("plain or mixed tables → null", () => {
    expect(tableAsDatabase(tableOf("| A | B |\n| --- | --- |\n| x | y |\n"), "/v/Home.md", "/v", paths)).toBeNull();
    expect(
      tableAsDatabase(tableOf("| N |\n| --- |\n| [a](Home/Tasks/Ship%20it.md) |\n| [b](Other/X.md) |\n"), "/v/Home.md", "/v", paths),
    ).toBeNull();
  });
});

import { resolveFileLink } from "../obsidian";
import { fileKind, notesOnly } from "../../lib/api";

describe("files", () => {
  const root = "/v";
  const files = ["/v/a.md", "/v/attachments/pic.png", "/v/sub/pic.png", "/v/docs/Report 2024.pdf", "/v/sub/note.md"];
  it("resolves [[file]] links like Obsidian", () => {
    expect(resolveFileLink("pic.png", files, "/v/sub/note.md", root)).toBe("/v/sub/pic.png");
    expect(resolveFileLink("pic.png", files, "/v/a.md", root)).toBe("/v/sub/pic.png".length < "/v/attachments/pic.png".length ? "/v/sub/pic.png" : "/v/attachments/pic.png");
    expect(resolveFileLink("attachments/pic.png", files, "/v/sub/note.md", root)).toBe("/v/attachments/pic.png");
    expect(resolveFileLink("Report 2024.pdf", files, "/v/a.md", root)).toBe("/v/docs/Report 2024.pdf");
    expect(resolveFileLink("a.md", files, "/v/a.md", root)).toBeNull();
    expect(resolveFileLink("Some note", files, "/v/a.md", root)).toBeNull();
  });
  it("file kinds and notes-only tree", () => {
    expect([fileKind("x.md"), fileKind("x.PDF"), fileKind("x.heic"), fileKind("x.zip")]).toEqual(["note", "pdf", "image", null]);
    const t = { name: "v", path: "/v", isDir: true, children: [
      { name: "a.md", path: "/v/a.md", isDir: false },
      { name: "p.png", path: "/v/p.png", isDir: false },
      { name: "d", path: "/v/d", isDir: true, children: [{ name: "x.pdf", path: "/v/d/x.pdf", isDir: false }] },
    ] };
    expect(JSON.stringify(notesOnly(t))).toBe(JSON.stringify({ ...t, children: [t.children[0], { ...t.children[2], children: [] }] }));
  });
});

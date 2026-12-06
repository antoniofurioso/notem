import { describe, expect, it } from "vitest";
import { readProps, renameProp, setProp, yamlScalar } from "./frontmatter";

const doc = `---
title: Hello
tags:
  - a
  - b
"Due date": 2024-01-02
done: false   # comment kept
---
# Body
text
`;

describe("readProps", () => {
  it("parses without turning dates into Date objects", () => {
    const { props } = readProps(doc);
    expect(props).toEqual({ title: "Hello", tags: ["a", "b"], "Due date": "2024-01-02", done: false });
  });
  it("bad yaml → error, no throw", () => {
    expect(readProps("---\na: [\n---\nx").error).toBeTruthy();
    expect(readProps("no frontmatter").props).toEqual({});
  });
});

describe("setProp changes only that key", () => {
  it("replace scalar", () => {
    const out = setProp(doc, "title", "New: title");
    expect(out).toBe(doc.replace("title: Hello", 'title: "New: title"'));
  });
  it("replace block list with scalar and back", () => {
    const out = setProp(doc, "tags", ["x"]);
    expect(out).toBe(doc.replace("tags:\n  - a\n  - b", "tags:\n  - x"));
    expect(readProps(setProp(doc, "tags", [])).props.tags).toEqual([]);
  });
  it("quoted keys, booleans, numbers", () => {
    expect(setProp(doc, "Due date", "2025-02-03")).toBe(doc.replace('"Due date": 2024-01-02', '"Due date": 2025-02-03'));
    expect(setProp(doc, "done", true)).toBe(doc.replace("done: false   # comment kept", "done: true"));
    expect(readProps(setProp(doc, "n", 3)).props.n).toBe(3);
  });
  it("add, remove, no frontmatter, CRLF", () => {
    expect(setProp(doc, "new", "v")).toBe(doc.replace("done: false   # comment kept\n", "done: false   # comment kept\nnew: v\n"));
    expect(setProp(doc, "tags", undefined)).toBe(doc.replace("tags:\n  - a\n  - b\n", ""));
    expect(setProp(doc, "missing", undefined)).toBe(doc);
    expect(setProp("# Hi\n", "a", "b")).toBe("---\na: b\n---\n# Hi\n");
    const crlf = "---\r\na: 1\r\n---\r\nbody";
    expect(setProp(crlf, "b", "x")).toBe("---\r\na: 1\r\nb: x\r\n---\r\nbody");
  });
  it("strings that look like other types stay strings", () => {
    for (const s of ["true", "no", "42", "1e3", "- item", "a: b", "#tag", "", " lead", "null"]) {
      expect(readProps(setProp(doc, "k", s)).props.k).toBe(s);
    }
    expect(yamlScalar("plain text")).toBe("plain text");
  });
  it("renameProp keeps the value lines", () => {
    expect(renameProp(doc, "tags", "Labels")).toBe(doc.replace("tags:\n", "Labels:\n"));
    expect(renameProp(doc, "Due date", "due")).toBe(doc.replace('"Due date":', "due:"));
  });
});

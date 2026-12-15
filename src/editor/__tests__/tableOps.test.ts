// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { baseExtensions } from "../extensions";
import { tableAt, tableOps } from "../tableOps";

const MD = "| Name | Qty |\n| --- | --- |\n| pear | 10 |\n| apple | 2 |\n|  | 5 |\n";
const mk = () => new Editor({ extensions: baseExtensions(), content: MD, contentType: "markdown" } as any);

/** Put the caret in cell (row, col) and run op. */
function run(ed: Editor, row: number, col: number, f: (s: any, t: any) => any) {
  let pos = -1;
  ed.state.doc.descendants((n, p) => {
    if (pos >= 0) return false;
    if (n.type.name === "table") {
      let rp = p + 1;
      for (let i = 0; i < row; i++) rp += n.child(i).nodeSize;
      let cp = rp + 1;
      for (let j = 0; j < col; j++) cp += n.child(row).child(j).nodeSize;
      pos = cp + 2;
      return false;
    }
  });
  ed.view.dispatch(ed.state.tr.setSelection(TextSelection.create(ed.state.doc, pos)));
  const t = tableAt(ed.state)!;
  expect([t.row, t.col]).toEqual([row, col]);
  const tr = f(ed.state, t);
  if (tr) ed.view.dispatch(tr);
  return { done: !!tr, md: ed.getMarkdown(), at: tableAt(ed.state) };
}
const lines = (md: string) => md.trim().split("\n").map((l) => l.replace(/\s+/g, " ").trim());

describe("table ops", () => {
  it("sorts body rows, empties last, numeric-aware", () => {
    const ed = mk();
    expect(lines(run(ed, 1, 0, (s, t) => tableOps.sortCol(s, t, 1)).md).slice(2)).toEqual(["| apple | 2 |", "| pear | 10 |", "| | 5 |"]);
    expect(lines(run(ed, 1, 1, (s, t) => tableOps.sortCol(s, t, -1)).md).slice(2)).toEqual(["| pear | 10 |", "| | 5 |", "| apple | 2 |"]);
  });
  it("moves and duplicates rows, never the header", () => {
    const ed = mk();
    const r = run(ed, 1, 0, (s, t) => tableOps.moveRow(s, t, 1));
    expect(lines(r.md)[2]).toBe("| apple | 2 |");
    expect([r.at!.row, r.at!.col]).toEqual([2, 0]);
    expect(run(ed, 1, 0, (s, t) => tableOps.moveRow(s, t, -1)).done).toBe(false);
    expect(run(ed, 0, 0, tableOps.duplicateRow).done).toBe(false);
    expect(lines(run(ed, 1, 0, tableOps.duplicateRow).md).length).toBe(6);
  });
  it("moves columns including the header", () => {
    const ed = mk();
    expect(lines(run(ed, 2, 0, (s, t) => tableOps.moveCol(s, t, 1)).md)[0]).toBe("| Qty | Name |");
  });
  it("aligns a column as GFM and reads it back", () => {
    const ed = mk();
    const md = run(ed, 1, 1, (s, t) => tableOps.alignCol(s, t, "right")).md;
    expect(lines(md)[1]).toMatch(/^\| -+ \| -+: \|$/);
    const back = new Editor({ extensions: baseExtensions(), content: md, contentType: "markdown" } as any);
    expect(back.getMarkdown()).toBe(md);
  });
});

import { EditorState, TextSelection, Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

/**
 * Whole-table edits (move/duplicate rows and columns, sort, align) for GFM tables:
 * one header row, no merged cells. Each op rebuilds the table and keeps the caret in
 * the cell it was in (or where that cell moved to).
 */

export type Align = "left" | "center" | "right" | null;
export type TableAt = { table: PMNode; pos: number; row: number; col: number };
type Grid = PMNode[][];
type Result = { grid: Grid; row: number; col: number } | null;

export function tableAt(state: EditorState): TableAt | null {
  const $p = (state.selection as any).$anchorCell ?? state.selection.$from;
  for (let d = $p.depth; d > 0; d--) {
    if ($p.node(d).type.name !== "table") continue;
    if ($p.depth < d + 1) return null;
    return { table: $p.node(d), pos: $p.before(d), row: $p.index(d), col: $p.index(d + 1) };
  }
  return null;
}

const gridOf = (table: PMNode): Grid => {
  const g: Grid = [];
  table.forEach((r) => {
    const cells: PMNode[] = [];
    r.forEach((c) => void cells.push(c));
    g.push(cells);
  });
  return g;
};

function rebuild(state: EditorState, t: TableAt, f: (g: Grid) => Result): Transaction | null {
  const res = f(gridOf(t.table));
  if (!res) return null;
  const rowType = t.table.child(0).type;
  const rows = res.grid.map((cells) => rowType.create(null, cells));
  const tr = state.tr.replaceWith(t.pos, t.pos + t.table.nodeSize, t.table.type.create(t.table.attrs, rows));
  let p = t.pos + 1;
  for (let i = 0; i < res.row; i++) p += rows[i].nodeSize;
  p += 1;
  for (let j = 0; j < res.col; j++) p += rows[res.row].child(j).nodeSize;
  return tr.setSelection(TextSelection.near(tr.doc.resolve(p + 1)));
}

const swap = <T,>(a: T[], i: number, j: number) => {
  const b = a.slice();
  [b[i], b[j]] = [b[j], b[i]];
  return b;
};

export const tableOps = {
  /** Body rows only: the header row stays first. */
  duplicateRow: (s: EditorState, t: TableAt) =>
    rebuild(s, t, (g) => (t.row < 1 ? null : { grid: [...g.slice(0, t.row + 1), g[t.row], ...g.slice(t.row + 1)], row: t.row + 1, col: t.col })),

  moveRow: (s: EditorState, t: TableAt, dir: -1 | 1) =>
    rebuild(s, t, (g) => {
      const to = t.row + dir;
      return t.row < 1 || to < 1 || to >= g.length ? null : { grid: swap(g, t.row, to), row: to, col: t.col };
    }),

  moveCol: (s: EditorState, t: TableAt, dir: -1 | 1) =>
    rebuild(s, t, (g) => {
      const to = t.col + dir;
      return to < 0 || to >= g[0].length ? null : { grid: g.map((r) => swap(r, t.col, to)), row: t.row, col: to };
    }),

  /** Sort body rows by this column; empty cells go last. */
  sortCol: (s: EditorState, t: TableAt, dir: 1 | -1) =>
    rebuild(s, t, (g) => {
      const key = (r: PMNode[]) => r[t.col]?.textContent.trim() ?? "";
      const body = g.slice(1).sort((a, b) => {
        const x = key(a), y = key(b);
        if (!x || !y) return (x ? 0 : 1) - (y ? 0 : 1);
        return dir * x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
      });
      return { grid: [g[0], ...body], row: t.row, col: t.col };
    }),

  alignCol: (s: EditorState, t: TableAt, align: Align) =>
    rebuild(s, t, (g) => ({
      grid: g.map((r) => r.map((c, j) => (j === t.col ? c.type.create({ ...c.attrs, align }, c.content, c.marks) : c))),
      row: t.row,
      col: t.col,
    })),
};

export const colAlign = (t: TableAt): Align => (t.table.child(0).maybeChild(t.col)?.attrs.align as Align) ?? null;

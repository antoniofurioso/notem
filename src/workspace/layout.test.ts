import { describe, expect, it } from "vitest";
import * as L from "./layout";

const paths = (l: L.Layout) => l.panes.map((p) => p.tabs.map((t, i) => (i === p.active ? `*${t}` : t)).join(","));

describe("layout", () => {
  it("replace / new tab / dedupe", () => {
    let l = L.emptyLayout();
    l = L.openPath(l, "a");
    l = L.openPath(l, "b"); // replaces a
    expect(paths(l)).toEqual(["*b"]);
    l = L.openPath(l, "c", "tab");
    expect(paths(l)).toEqual(["b,*c"]);
    l = L.openPath(l, "b", "tab"); // already open → activate
    expect(paths(l)).toEqual(["*b,c"]);
  });
  it("split, focus, close pane", () => {
    let l = L.openPath(L.emptyLayout(), "a");
    l = L.splitRight(l);
    expect(paths(l)).toEqual(["*a", "*a"]);
    expect(l.focused).toBe(1);
    l = L.openPath(l, "b");
    expect(paths(l)).toEqual(["*a", "*b"]);
    l = L.openPath(l, "c", "split"); // goes to the other pane as a tab
    expect(paths(l)).toEqual(["a,*c", "*b"]);
    expect(l.focused).toBe(0);
    l = L.closeTab(l, 1, 0); // right pane empty → removed
    expect(paths(l)).toEqual(["a,*c"]);
    expect(l.focused).toBe(0);
  });
  it("close keeps a sensible active tab", () => {
    let l = L.openPath(L.openPath(L.openPath(L.emptyLayout(), "a"), "b", "tab"), "c", "tab");
    l = L.activateTab(l, 0, 1);
    l = L.closeTab(l, 0, 1);
    expect(paths(l)).toEqual(["a,*c"]);
    l = L.closeTab(l, 0, 1);
    l = L.closeTab(l, 0, 0);
    expect(paths(l)).toEqual([""]);
  });
  it("relocate / remove / cycle / new tab", () => {
    let l = L.openPath(L.openPath(L.emptyLayout(), "/v/dir/a.md"), "/v/b.md", "tab");
    l = L.relocate(l, "/v/dir", "/v/moved");
    expect(paths(l)).toEqual(["/v/moved/a.md,*/v/b.md"]);
    l = L.cycleTab(l, 1);
    expect(L.activePath(l)).toBe("/v/moved/a.md");
    l = L.removeWithin(l, "/v/moved");
    expect(paths(l)).toEqual(["*/v/b.md"]);
    l = L.newTab(l);
    expect(paths(l)).toEqual(["/v/b.md,*"]);
    expect(L.activePath(l)).toBeNull();
  });
  it("serialize / restore drops missing files", () => {
    let l = L.openPath(L.openPath(L.emptyLayout(), "a"), "b", "tab");
    l = L.openPath(l, "c", "split");
    const r = L.restore(JSON.parse(JSON.stringify(L.serialize(l))), (p) => p !== "a");
    expect(paths(r)).toEqual(["*b", "*c"]);
    expect(r.focused).toBe(1);
    expect(paths(L.restore(null, () => true))).toEqual([""]);
  });
});

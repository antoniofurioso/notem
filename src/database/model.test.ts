import { describe, expect, it } from "vitest";
import * as M from "./model";

const row = (title: string, props: Record<string, any>): M.DbRow => ({ path: `/v/db/${title}.md`, title, props, image: null, modified: 0 });

describe("inferType", () => {
  it("recognizes Notion-exported values", () => {
    expect(M.inferType([true, false])).toBe("checkbox");
    expect(M.inferType(["Yes", "No", ""])).toBe("checkbox");
    expect(M.inferType([3, 4.5])).toBe("number");
    expect(M.inferType([["a"], "b"])).toBe("multi_select");
    expect(M.inferType(["March 5, 2026 5:31 PM", "December 1, 2024"])).toBe("date");
    expect(M.inferType(["2024-01-02", "2024-02-03"])).toBe("date");
    expect(M.inferType(["https://a.com", "http://b.org/x"])).toBe("url");
    expect(M.inferType(["Done", "Todo", "Done", "In progress"])).toBe("select");
    expect(M.inferType(["Blog, SEO", "SEO", "Blog, Resources"])).toBe("multi_select");
    expect(M.inferType(["unique one", "unique two", "unique three"])).toBe("text");
    expect(M.inferType([])).toBe("text");
  });
});

describe("columns / sort / filter", () => {
  const rows = [
    row("b", { Name: "b", Status: "Done", Due: "March 5, 2026", n: 2 }),
    row("a", { Name: "a", Status: "Todo", Due: "January 1, 2026", n: 10, extra: "x" }),
    row("c", { Name: "c", Status: "Done" }),
  ];
  it("columns: configured order, then new keys; title prop hidden", () => {
    expect(M.columnsOf({ columns: ["Due", "Status"] }, rows)).toEqual(["Due", "Status", "n", "extra"]);
  });
  it("sorts by type, empties last", () => {
    const cfg: M.DbConfig = { sort: { by: "Due" } };
    expect(M.sortRows(rows, cfg, rows).map((r) => r.title)).toEqual(["a", "b", "c"]);
    expect(M.sortRows(rows, { sort: { by: "n", desc: true } }, rows).map((r) => r.title)).toEqual(["a", "b", "c"]);
    expect(M.sortRows(rows, {}, rows).map((r) => r.title)).toEqual(["a", "b", "c"]);
    expect(M.sortRows(rows, { sort: { by: "Name", desc: true } }, rows).map((r) => r.title)).toEqual(["c", "b", "a"]);
  });
  it("filters across title and values", () => {
    expect(M.filterRows(rows, "todo").map((r) => r.title)).toEqual(["a"]);
  });
  it("options most-used first", () => {
    expect(M.optionsOf(rows, "Status", "select")).toEqual(["Done", "Todo"]);
  });
});

describe("config", () => {
  it("round-trips and drops empty fields", () => {
    const c: M.DbConfig = { source: "Tasks", view: "board", columns: ["A", "B"], hidden: [], widths: { A: 200 }, groupBy: "Status" };
    const text = M.serializeConfig(c);
    expect(text).not.toContain("hidden");
    expect(M.parseConfig(text).config).toEqual({ source: "Tasks", view: "board", columns: ["A", "B"], widths: { A: 200 }, groupBy: "Status" });
    expect(M.parseConfig("source: [").error).toBeTruthy();
  });
  it("lists", () => {
    expect(M.listOf("a, b,  c")).toEqual(["a", "b", "c"]);
    expect(M.listOf(["x", ""])).toEqual(["x"]);
  });
});

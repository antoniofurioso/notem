import { describe, expect, it } from "vitest";
import { findHome, pairUp } from "./Sidebar";

const f = (name: string) => ({ name, path: `/v/${name}`, isDir: false });
const d = (name: string) => ({ name, path: `/v/${name}`, isDir: true, children: [] });

describe("sidebar tree", () => {
  it("merges X.md with sibling folder X/", () => {
    const items = pairUp([d("Home"), d("Misc"), f("Home.md"), f("Loose.md")]);
    expect(items.map((i) => [i.node.name, i.note ?? null])).toEqual([
      ["Home", "/v/Home.md"],
      ["Misc", null],
      ["Loose.md", null],
    ]);
  });
  it("finds home by name, else the only top-level page with subpages", () => {
    expect(findHome(pairUp([f("a.md"), f("README.md")]))?.node.name).toBe("README.md");
    expect(findHome(pairUp([d("Wiki"), f("Wiki.md"), d("x")]))?.node.name).toBe("Wiki");
    expect(findHome(pairUp([f("a.md"), f("b.md")]))).toBeUndefined();
  });
});

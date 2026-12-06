import yaml from "js-yaml";
import type { PropValue, Props } from "../lib/frontmatter";

export type PropType = "text" | "number" | "select" | "multi_select" | "date" | "checkbox" | "url" | "email" | "relation";
export const PROP_TYPES: { id: PropType; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "number", label: "Number" },
  { id: "select", label: "Select" },
  { id: "multi_select", label: "Multi-select" },
  { id: "date", label: "Date" },
  { id: "checkbox", label: "Checkbox" },
  { id: "url", label: "URL" },
  { id: "email", label: "Email" },
  { id: "relation", label: "Relation" },
];
export type ViewKind = "table" | "gallery" | "board";

/** What the ```notem-database block stores. Everything is optional. */
export type DbConfig = {
  source?: string; // folder with the rows, relative to the note
  view?: ViewKind;
  title?: string; // label of the title column (file name); a property with this name is hidden
  columns?: string[]; // order
  hidden?: string[];
  types?: Record<string, PropType>;
  widths?: Record<string, number>;
  wrap?: boolean;
  sort?: { by: string; desc?: boolean };
  groupBy?: string;
};

export type DbRow = { path: string; title: string; props: Props; image: string | null; modified: number };

export const TITLE = "\u0000title"; // in-memory column id of the file-name column
/** How the title column is named in the saved settings (its label, e.g. "Name"). */
export const titleKey = (c: DbConfig) => c.title ?? "Name";

export function parseConfig(text: string): { config: DbConfig; error?: string } {
  try {
    const c = yaml.load(text, { schema: yaml.CORE_SCHEMA });
    return { config: c && typeof c === "object" ? (c as DbConfig) : {} };
  } catch (e) {
    return { config: {}, error: String(e) };
  }
}

export function serializeConfig(c: DbConfig): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (v === undefined || (Array.isArray(v) && !v.length) || (v && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)) continue;
    clean[k] = v;
  }
  return yaml.dump(clean, { flowLevel: 1, lineWidth: 1000, quotingType: '"' }).trimEnd();
}

// ---------- values ----------

export const isEmpty = (v: PropValue | undefined) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

/** Items of a multi-select / relation: YAML list, or Notion's "a, b, c". */
export function listOf(v: PropValue | undefined): string[] {
  if (isEmpty(v)) return [];
  if (Array.isArray(v)) return v.filter((x) => !isEmpty(x)).map(String);
  return String(v)
    .split(/,\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const textOf = (v: PropValue | undefined): string =>
  isEmpty(v) ? "" : Array.isArray(v) ? listOf(v).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);

const MONTH_DATE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}( \d{1,2}:\d{2}( ?[AP]M)?)?( \(\w+\))?$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?/;
export const looksLikeDate = (s: string) => ISO_DATE.test(s) || MONTH_DATE.test(s);
export const dateValue = (s: string) => {
  const t = Date.parse(s.replace(/ \(\w+\)$/, ""));
  return isNaN(t) ? null : t;
};

/** Guess a column's type from its values (the user can change it; that choice is saved in the block). */
export function inferType(values: (PropValue | undefined)[]): PropType {
  const vs = values.filter((v) => !isEmpty(v)) as PropValue[];
  if (!vs.length) return "text";
  if (vs.every((v) => typeof v === "boolean")) return "checkbox";
  if (vs.every((v) => typeof v === "number")) return "number";
  if (vs.some((v) => Array.isArray(v))) return "multi_select";
  const ss = vs.map((v) => String(v));
  if (ss.every((s) => /^https?:\/\/\S+$/.test(s))) return "url";
  if (ss.every((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))) return "email";
  if (ss.every(looksLikeDate)) return "date";
  if (ss.every((s) => s === "Yes" || s === "No")) return "checkbox";
  const short = ss.every((s) => s.length <= 40 && !s.includes("\n"));
  if (!short) return "text";
  // comma lists whose items repeat across rows → multi-select
  const items = ss.flatMap((s) => s.split(/,\s+/));
  const distinctItems = new Set(items).size;
  if (ss.some((s) => /,\s/.test(s)) && distinctItems < items.length && items.every((i) => i.length <= 30)) return "multi_select";
  // few distinct values that repeat → select
  const distinct = new Set(ss).size;
  if (ss.length >= 2 && distinct < ss.length && distinct <= Math.max(12, ss.length / 3)) return "select";
  return "text";
}

/** Columns to show, in order: configured order first, then any new properties found in rows. */
export function columnsOf(config: DbConfig, rows: DbRow[]): string[] {
  const titleKey = config.title ?? "Name";
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (k: string) => {
    if (k === titleKey || seen.has(k)) return;
    seen.add(k);
    out.push(k);
  };
  (config.columns ?? []).forEach(add);
  rows.forEach((r) => Object.keys(r.props).forEach(add));
  return out;
}

export function typeOf(config: DbConfig, rows: DbRow[], key: string): PropType {
  return config.types?.[key] ?? inferType(rows.map((r) => r.props[key]));
}

/** Select options seen in the column, most used first. */
export function optionsOf(rows: DbRow[], key: string, type: PropType): string[] {
  const count = new Map<string, number>();
  for (const r of rows) {
    const vals = type === "multi_select" ? listOf(r.props[key]) : isEmpty(r.props[key]) ? [] : [textOf(r.props[key])];
    vals.forEach((v) => count.set(v, (count.get(v) ?? 0) + 1));
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}

/** Stable color for a select option (Notion-like pastel palette). */
const PALETTE = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export function optionColor(option: string) {
  let h = 0;
  for (const c of option) h = (h * 31 + c.charCodeAt(0)) | 0;
  return PALETTE[Math.abs(h) % PALETTE.length];
}

function sortKey(r: DbRow, key: string, type: PropType): string | number {
  if (key === TITLE) return r.title.toLowerCase();
  const v = r.props[key];
  if (isEmpty(v)) return "";
  if (type === "number") return Number(v);
  if (type === "date") return dateValue(String(v)) ?? String(v);
  if (type === "checkbox") return v === true || v === "Yes" ? 1 : 0;
  return textOf(v).toLowerCase();
}

export function sortRows(rows: DbRow[], config: DbConfig, all: DbRow[]): DbRow[] {
  const s = config.sort;
  if (!s) return [...rows].sort((a, b) => a.title.localeCompare(b.title));
  const by = s.by === titleKey(config) ? TITLE : s.by;
  const type = by === TITLE ? "text" : typeOf(config, all, by);
  const dir = s.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = sortKey(a, by, type);
    const y = sortKey(b, by, type);
    if (x === "" && y !== "") return 1; // empty last
    if (y === "" && x !== "") return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

export function filterRows(rows: DbRow[], q: string): DbRow[] {
  const n = q.trim().toLowerCase();
  if (!n) return rows;
  return rows.filter((r) => r.title.toLowerCase().includes(n) || Object.values(r.props).some((v) => textOf(v).toLowerCase().includes(n)));
}

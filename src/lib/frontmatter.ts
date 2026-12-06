import yaml from "js-yaml";
import { splitFrontmatter } from "../editor/markdown";

export type PropValue = string | number | boolean | null | PropValue[] | { [k: string]: PropValue };
export type Props = Record<string, PropValue>;

/** Read YAML frontmatter (no date/timestamp magic: dates stay strings). Bad YAML → {} + error. */
export function readProps(text: string): { props: Props; error?: string } {
  const { frontmatter } = splitFrontmatter(text);
  if (!frontmatter) return { props: {} };
  const inner = frontmatter.replace(/^---[ \t]*\r?\n/, "").replace(/\r?\n?---[ \t]*(\r?\n)?$/, "");
  try {
    const data = yaml.load(inner, { schema: yaml.CORE_SCHEMA });
    return { props: data && typeof data === "object" && !Array.isArray(data) ? (data as Props) : {} };
  } catch (e) {
    return { props: {}, error: String(e) };
  }
}

/** `---\n` + inner + `\n---\n` */
const FM_PARTS = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n)?)$/;

const RESERVED = /^(true|false|yes|no|on|off|null|~)$/i;

/** A YAML scalar that reads back as the same string/number/boolean. */
export function yamlScalar(v: string | number | boolean): string {
  if (typeof v !== "string") return String(v);
  const plain =
    v !== "" &&
    !/^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(v) &&
    !/: |\s#|\s$|[\n\r\t]/.test(v) &&
    !v.endsWith(":") &&
    !RESERVED.test(v) &&
    isNaN(Number(v));
  return plain ? v : JSON.stringify(v);
}

const keyText = (k: string) => (/^[A-Za-z_][\w -]*$/.test(k) && !k.endsWith(" ") ? k : JSON.stringify(k));

function serialize(key: string, value: PropValue, eol: string, keyToken?: string): string {
  const k = keyToken ?? keyText(key);
  if (Array.isArray(value)) {
    if (!value.length) return `${k}: []`;
    return [`${k}:`, ...value.map((x) => `  - ${yamlScalar(x === null || typeof x === "object" ? JSON.stringify(x) : x)}`)].join(eol);
  }
  if (value === null) return `${k}:`;
  if (typeof value === "object") return `${k}: ${JSON.stringify(value)}`;
  return `${k}: ${yamlScalar(value)}`;
}

/** Index range [start, end) of the lines belonging to top-level `key` in the frontmatter lines. */
function findKey(lines: string[], key: string): [number, number] | null {
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s#'"][^:]*?))\s*:(\s|$)/.exec(lines[i]);
    if (!m) continue;
    const k = m[1] !== undefined ? JSON.parse(`"${m[1]}"`) : (m[2] ?? m[3]);
    if (k !== key) continue;
    let end = i + 1;
    while (end < lines.length && /^(\s+\S|-\s|-$)/.test(lines[end])) end++;
    return [i, end];
  }
  return null;
}

/**
 * Set (or remove, with `undefined`) one top-level property. Only that key's
 * lines change; everything else in the file stays byte-for-byte the same.
 */
export function setProp(text: string, key: string, value: PropValue | undefined): string {
  const { frontmatter, body } = splitFrontmatter(text);
  const eol = /\r\n/.test(frontmatter || text) ? "\r\n" : "\n";
  if (!frontmatter) {
    if (value === undefined) return text;
    return `---${eol}${serialize(key, value, eol)}${eol}---${eol}${text}`;
  }
  const [, open, inner, close] = FM_PARTS.exec(frontmatter)!;
  const lines = inner === "" ? [] : inner.split(/\r?\n/);
  const at = findKey(lines, key);
  if (at) {
    const [s, e] = at;
    const token = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^\s#'"][^:]*?)\s*:/.exec(lines[s])?.[1]; // keep the key as written
    lines.splice(s, e - s, ...(value === undefined ? [] : [serialize(key, value, eol, token)]));
  } else if (value !== undefined) {
    lines.push(serialize(key, value, eol));
  } else {
    return text;
  }
  return `${open}${lines.join(eol)}${close}${body}`;
}

/** Rename a top-level key, keeping its value lines as they are. */
export function renameProp(text: string, from: string, to: string): string {
  const { frontmatter, body } = splitFrontmatter(text);
  if (!frontmatter || from === to) return text;
  const eol = /\r\n/.test(frontmatter) ? "\r\n" : "\n";
  const [, open, inner, close] = FM_PARTS.exec(frontmatter)!;
  const lines = inner.split(/\r?\n/);
  const at = findKey(lines, from);
  if (!at) return text;
  lines[at[0]] = lines[at[0]].replace(/^("(?:[^"\\]|\\.)*"|'[^']*'|[^\s#'"][^:]*?)(\s*:)/, `${keyText(to)}$2`);
  return `${open}${lines.join(eol)}${close}${body}`;
}

/** Props from the YAML between the `---` lines. */
export function propsFromYaml(inner: string): Props {
  if (!inner.trim()) return {};
  try {
    const data = yaml.load(inner, { schema: yaml.CORE_SCHEMA });
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Props) : {};
  } catch {
    return {};
  }
}

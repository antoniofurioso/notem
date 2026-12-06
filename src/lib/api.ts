import { invoke } from "@tauri-apps/api/core";

export type TreeNode = {
  name: string;
  path: string;
  isDir: boolean;
  children?: TreeNode[];
};

export type SearchHit = { path: string; line: number; snippet: string };
export type ImportSummary = { pages: number; databases: number; attachments: number; warnings: string[]; dest: string };

export const api = {
  openFolder: (path: string) => invoke<string>("open_folder", { path }),
  listTree: () => invoke<TreeNode>("list_tree"),
  readNote: (path: string) => invoke<string>("read_note", { path }),
  writeNote: (path: string, content: string) => invoke<void>("write_note", { path, content }),
  createNote: (dir: string, name = "Untitled") => invoke<string>("create_note", { dir, name }),
  createFolder: (dir: string, name = "New folder") => invoke<string>("create_folder", { dir, name }),
  rename: (path: string, newName: string) => invoke<string>("rename", { path, newName }),
  movePath: (path: string, destDir: string) => invoke<string>("move_path", { path, destDir }),
  trash: (path: string) => invoke<void>("trash", { path }),
  importAttachment: (notePath: string, src: string) => invoke<string>("import_attachment", { notePath, src }),
  saveAttachment: (notePath: string, name: string, bytes: Uint8Array) =>
    invoke<string>("save_attachment", { notePath, name, bytes: Array.from(bytes) }),
  listRows: (dir: string) => invoke<{ path: string; frontmatter: string; image: string | null; modified: number }[]>("list_rows", { dir }),
  search: (query: string) => invoke<SearchHit[]>("search", { query }),
  importNotion: (zipPath: string, destDir: string) => invoke<ImportSummary>("import_notion", { zipPath, destDir }),
};

export const parentDir = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
export const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const noteTitle = (p: string) => baseName(p).replace(/\.md$/i, "");
/** True if `p` is `base` or inside it. */
export const isWithin = (p: string, base: string) => p === base || p.startsWith(base + "/");

/** All `.md` files in the tree, depth-first. */
export function flattenNotes(tree: TreeNode | null): string[] {
  const out: string[] = [];
  const walk = (n: TreeNode) => {
    if (!n.isDir) out.push(n.path);
    n.children?.forEach(walk);
  };
  if (tree) walk(tree);
  return out;
}

import { invoke } from "@tauri-apps/api/core";

export type TreeNode = {
  name: string;
  path: string;
  isDir: boolean;
  children?: TreeNode[];
};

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
};

export const parentDir = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
export const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const noteTitle = (p: string) => baseName(p).replace(/\.md$/i, "");
/** True if `p` is `base` or inside it. */
export const isWithin = (p: string, base: string) => p === base || p.startsWith(base + "/");

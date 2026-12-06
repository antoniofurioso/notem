import { store } from "./settings";
import { baseName } from "./api";

/** A workspace is a folder Notem remembers (like an Obsidian vault). */
export type Workspace = { path: string; name: string };

export async function listWorkspaces(): Promise<Workspace[]> {
  const s = await store();
  const list = (await s.get<Workspace[]>("workspaces")) ?? [];
  // migrate: folders opened before workspaces existed
  const last = await s.get<string>("lastFolder");
  if (last && !list.some((w) => w.path === last)) {
    list.unshift({ path: last, name: baseName(last) });
    await s.set("workspaces", list);
  }
  return list;
}

async function save(list: Workspace[]) {
  await (await store()).set("workspaces", list);
  return list;
}

/** Add (or keep) a folder in the list; returns the updated list. */
export async function addWorkspace(path: string): Promise<Workspace[]> {
  const list = await listWorkspaces();
  if (list.some((w) => w.path === path)) return list;
  return save([...list, { path, name: baseName(path) || path }]);
}

export async function renameWorkspace(path: string, name: string): Promise<Workspace[]> {
  const list = await listWorkspaces();
  return save(list.map((w) => (w.path === path ? { ...w, name: name.trim() || baseName(path) } : w)));
}

/** Remove from the list only; the folder and its notes are untouched. */
export async function removeWorkspace(path: string): Promise<Workspace[]> {
  const s = await store();
  const list = (await listWorkspaces()).filter((w) => w.path !== path);
  const layouts = (await s.get<Record<string, unknown>>("layouts")) ?? {};
  delete layouts[path];
  await s.set("layouts", layouts);
  return save(list);
}

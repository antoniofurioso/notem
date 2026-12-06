/** Panes (split view, max 2 side by side) each holding tabs of note paths. "" = empty "New tab". */
export type Pane = { id: string; tabs: string[]; active: number };
export type Layout = { panes: Pane[]; focused: number };
export type OpenMode = "replace" | "tab" | "split";

let seq = 0;
const newPane = (tabs: string[]): Pane => ({ id: `p${++seq}`, tabs, active: Math.max(0, tabs.length - 1) });

export const emptyLayout = (): Layout => ({ panes: [newPane([])], focused: 0 });

export const activePath = (l: Layout, pane = l.focused): string | null => {
  const p = l.panes[pane];
  return p?.tabs[p.active] || null;
};

const withPane = (l: Layout, i: number, f: (p: Pane) => Pane): Layout => ({
  ...l,
  panes: l.panes.map((p, j) => (j === i ? f(p) : p)),
});

/** Open a note: in the current tab, a new tab, or the pane to the right. */
export function openPath(l: Layout, path: string, mode: OpenMode = "replace"): Layout {
  if (mode === "split") {
    if (l.panes.length === 1) return { panes: [...l.panes, newPane([path])], focused: 1 };
    const other = l.focused === 0 ? 1 : 0;
    return openPath({ ...l, focused: other }, path, "tab");
  }
  return withPane(l, l.focused, (p) => {
    const existing = p.tabs.indexOf(path);
    if (existing >= 0) return { ...p, active: existing };
    if (p.tabs.length === 0) return { ...p, tabs: [path], active: 0 };
    if (mode === "replace") return { ...p, tabs: p.tabs.map((t, i) => (i === p.active ? path : t)) };
    const tabs = [...p.tabs];
    tabs.splice(p.active + 1, 0, path);
    return { ...p, tabs, active: p.active + 1 };
  });
}

export function newTab(l: Layout): Layout {
  return withPane(l, l.focused, (p) => {
    const tabs = [...p.tabs];
    tabs.splice(p.active + 1, 0, "");
    return { ...p, tabs, active: p.tabs.length ? p.active + 1 : 0 };
  });
}

export function closeTab(l: Layout, pane: number, tab: number): Layout {
  const p = l.panes[pane];
  if (!p) return l;
  const tabs = p.tabs.filter((_, i) => i !== tab);
  if (tabs.length === 0 && l.panes.length > 1) {
    const panes = l.panes.filter((_, i) => i !== pane);
    return { panes, focused: Math.min(l.focused >= pane ? Math.max(0, l.focused - 1) : l.focused, panes.length - 1) };
  }
  const active = tab < p.active ? p.active - 1 : Math.min(p.active, tabs.length - 1);
  return withPane(l, pane, () => ({ ...p, tabs, active: Math.max(0, active) }));
}

export const activateTab = (l: Layout, pane: number, tab: number): Layout =>
  withPane({ ...l, focused: pane }, pane, (p) => ({ ...p, active: Math.max(0, Math.min(tab, p.tabs.length - 1)) }));

export const focusPane = (l: Layout, pane: number): Layout => (pane < l.panes.length ? { ...l, focused: pane } : l);

export function cycleTab(l: Layout, dir: 1 | -1): Layout {
  const p = l.panes[l.focused];
  if (!p || p.tabs.length < 2) return l;
  return activateTab(l, l.focused, (p.active + dir + p.tabs.length) % p.tabs.length);
}

/** Split: show the current note in a new pane on the right (or focus the existing right pane). */
export function splitRight(l: Layout): Layout {
  if (l.panes.length > 1) return { ...l, focused: l.focused === 0 ? 1 : 0 };
  return { panes: [...l.panes, newPane([activePath(l) ?? ""])], focused: 1 };
}

/** A file or folder was renamed/moved: fix every tab inside it. */
export function relocate(l: Layout, from: string, to: string): Layout {
  const fix = (t: string) => (t === from || t.startsWith(from + "/") ? to + t.slice(from.length) : t);
  return { ...l, panes: l.panes.map((p) => ({ ...p, tabs: p.tabs.map(fix) })) };
}

/** A file or folder was deleted: close every tab inside it. */
export function removeWithin(l: Layout, path: string): Layout {
  let out = l;
  for (let pi = out.panes.length - 1; pi >= 0; pi--) {
    for (let ti = out.panes[pi].tabs.length - 1; ti >= 0; ti--) {
      const t = out.panes[pi].tabs[ti];
      if (t === path || t.startsWith(path + "/")) out = closeTab(out, pi, ti);
    }
  }
  return out;
}

/** For saving/restoring per folder. */
export const serialize = (l: Layout) => ({ panes: l.panes.map((p) => ({ tabs: p.tabs, active: p.active })), focused: l.focused });
export function restore(saved: unknown, exists: (p: string) => boolean): Layout {
  const s = saved as { panes?: { tabs?: string[]; active?: number }[]; focused?: number } | null;
  const panes = (s?.panes ?? [])
    .slice(0, 2)
    .map((p) => {
      const tabs = (p.tabs ?? []).filter((t) => typeof t === "string" && t && exists(t));
      return { ...newPane(tabs), active: Math.min(Math.max(0, p.active ?? 0), Math.max(0, tabs.length - 1)) };
    })
    .filter((p) => p.tabs.length);
  if (!panes.length) return emptyLayout();
  return { panes, focused: Math.min(s?.focused ?? 0, panes.length - 1) };
}

import { load, Store } from "@tauri-apps/plugin-store";
import { getCurrentWindow } from "@tauri-apps/api/window";

let storePromise: Promise<Store> | null = null;
export const store = () => (storePromise ??= load("settings.json", { autoSave: true, defaults: {} }));

export type Theme = "system" | "light" | "dark";

let mql: MediaQueryList | null = null;
let mqlListener: (() => void) | null = null;

/** Apply the theme to the page (`dark` class) and the native window chrome. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const set = (dark: boolean) => {
    root.classList.toggle("dark", dark);
    root.classList.toggle("light", !dark);
  };
  mql ??= window.matchMedia("(prefers-color-scheme: dark)");
  if (mqlListener) mql.removeEventListener("change", mqlListener);
  mqlListener = null;
  if (theme === "system") {
    mqlListener = () => set(mql!.matches);
    mql.addEventListener("change", mqlListener);
    set(mql.matches);
  } else {
    set(theme === "dark");
  }
  getCurrentWindow()
    .setTheme(theme === "system" ? null : theme)
    .catch(() => {});
}

export async function loadTheme(): Promise<Theme> {
  return ((await (await store()).get<Theme>("theme")) ?? "system") as Theme;
}

export async function saveTheme(theme: Theme) {
  await (await store()).set("theme", theme);
}

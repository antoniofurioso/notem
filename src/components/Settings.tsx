import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { store } from "../lib/settings";
import { Monitor, Moon, Sun, X } from "lucide-react";
import { Theme } from "../lib/settings";

type Props = {
  theme: Theme;
  setTheme: (t: Theme) => void;
  showAttachments: boolean;
  setShowAttachments: (v: boolean) => void;
  folder: string | null;
  onChangeFolder: () => void;
  onClose: () => void;
};

const THEMES: { id: Theme; label: string; icon: typeof Sun }[] = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

export function Settings({ theme, setTheme, showAttachments, setShowAttachments, folder, onChangeFolder, onClose }: Props) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 dark:bg-black/50" onMouseDown={onClose}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="w-[420px] rounded-xl border border-black/10 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-neutral-800"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Settings</h2>
          <button onClick={onClose} className="rounded p-1 text-neutral-400 hover:bg-black/5 dark:hover:bg-white/10">
            <X size={16} />
          </button>
        </div>

        <div className="mb-1.5 text-[12px] font-medium text-neutral-500">Appearance</div>
        <div className="mb-5 grid grid-cols-3 gap-2">
          {THEMES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTheme(id)}
              className={`flex flex-col items-center gap-1.5 rounded-lg border px-3 py-3 text-[13px] ${
                theme === id
                  ? "border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-400"
                  : "border-black/10 hover:bg-black/[.03] dark:border-white/10 dark:hover:bg-white/[.04]"
              }`}
            >
              <Icon size={18} strokeWidth={1.75} />
              {label}
            </button>
          ))}
        </div>

        <div className="mb-5">
          <div className="mb-1.5 text-[12px] font-medium text-neutral-500">Sidebar</div>
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={showAttachments} onChange={(e) => setShowAttachments(e.target.checked)} />
            Show images and PDFs
          </label>
        </div>

        <UpdatesSetting />

        <div className="mb-1.5 text-[12px] font-medium text-neutral-500">Workspace folder</div>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 truncate rounded-md bg-black/[.04] px-2.5 py-1.5 font-mono text-[12px] dark:bg-white/[.06]" title={folder ?? ""}>
            {folder ?? "None"}
          </div>
          <button
            onClick={onChangeFolder}
            className="shrink-0 rounded-md border border-black/10 px-2.5 py-1.5 text-[13px] hover:bg-black/[.04] dark:border-white/10 dark:hover:bg-white/[.06]"
          >
            Add workspace…
          </button>
        </div>
      </div>
    </div>
  );
}

function UpdatesSetting() {
  const [auto, setAuto] = useState(true);
  const [version, setVersion] = useState("");
  useEffect(() => {
    store()
      .then((s) => s.get<boolean>("autoUpdate"))
      .then((v) => setAuto(v !== false));
    getVersion().then(setVersion).catch(() => {});
  }, []);
  return (
    <div className="mb-5">
      <div className="mb-1.5 text-[12px] font-medium text-neutral-500">Updates</div>
      <label className="flex items-center gap-2 text-[13px]">
        <input
          type="checkbox"
          checked={auto}
          onChange={async (e) => {
            setAuto(e.target.checked);
            await (await store()).set("autoUpdate", e.target.checked);
          }}
        />
        Check for updates automatically
        {version && <span className="ml-auto text-[12px] text-neutral-400">Version {version}</span>}
      </label>
    </div>
  );
}

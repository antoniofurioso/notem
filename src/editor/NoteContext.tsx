import { createContext, useContext } from "react";

/** What blocks inside a note (e.g. database views) need from the app. */
export type NoteCtx = {
  path: string;
  root: string | null;
  /** every note in the folder */
  paths: string[];
  open: (path: string, newTab: boolean) => void;
  openUrl: (url: string) => void;
  /** note shown edge to edge instead of the 720px column */
  wide?: boolean;
  toggleWide?: () => void;
};

export const NoteContext = createContext<NoteCtx | null>(null);
export const useNoteCtx = () => useContext(NoteContext);

/** Fired when the database view renames a row note, so open tabs follow: detail = {from, to}. */
export const RELOCATED_EVENT = "notem:relocated";

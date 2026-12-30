import { invoke } from "@tauri-apps/api/core";
import type { PaletteSource } from "../shared/PaletteSettings";

export const desktopPaletteSource: PaletteSource = {
  load: async () => { const raw = await invoke<string | null>("get_color_palette"); return raw ? JSON.parse(raw) : null; },
  save: async p => { await invoke("save_color_palette", { paletteJson: JSON.stringify(p) }); },
};

export const defaults = {
  proactive: "#d64545", reactive: "#ee8b2d", active: "#e6bb29", preactive: "#2fa879",
  rankRed: "#d64545", rankOrange: "#ee8b2d", rankYellow: "#e6bb29", rankGreen: "#2fa879",
  deep_work: "#4f80d9", micro: "#e6bb29", passive: "#2fa879", locked: "#879b91",
  blue: "#dcecff", red: "#f8dfe1", green: "#dff1e4", white: "#f2f3f4", yellow: "#fff0c9",
  accent: "#0f9d78", bg: "#f4f8f7", panel: "#ffffff", ink: "#14201d", success: "#2fa879", danger: "#d64545",
};
export type ColorKey = keyof typeof defaults;
export type Palette = { colors: Record<ColorKey, string>; cardStyle: "border" | "tint" | "full"; tint: number };
export const defaultPalette = (): Palette => ({ colors: { ...defaults }, cardStyle: "border", tint: 10 });
export function normalizePalette(raw: unknown): Palette {
  const out = defaultPalette();
  if (!raw || typeof raw !== "object") return out;
  const p = raw as Partial<Palette>;
  for (const key of Object.keys(defaults) as ColorKey[]) {
    const value = p.colors?.[key];
    if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) out.colors[key] = value;
  }
  if (p.cardStyle === "border" || p.cardStyle === "tint" || p.cardStyle === "full") out.cardStyle = p.cardStyle;
  if (typeof p.tint === "number" && Number.isFinite(p.tint)) out.tint = Math.max(4, Math.min(35, Math.round(p.tint)));
  return out;
}
let current = defaultPalette();
export const getPalette = () => current;
export function rankColor(rank: number): string {
  const n = Math.max(1, Math.min(10, Math.round(rank))), c = current.colors;
  return n <= 2 ? c.rankRed : n <= 5 ? c.rankOrange : n <= 7 ? c.rankYellow : c.rankGreen;
}
export function applyPalette(p: Palette) {
  current = normalizePalette(p);
  const root = document.documentElement;
  for (const [key, color] of Object.entries(current.colors)) {
    root.style.setProperty(`--pal-${key}`, color);
    const [r,g,b] = [1,3,5].map(i => parseInt(color.slice(i,i+2),16));
    root.style.setProperty(`--pal-${key}-ink`, r*0.299+g*0.587+b*0.114 > 150 ? "#14201d" : "#ffffff");
  }
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const darkDefaults: Partial<Record<ColorKey, string>> = { bg: "#0f1715", panel: "#16211e", ink: "#e7f1ee", accent: "#2bc596" };
  for (const key of ["bg", "panel", "ink", "accent"] as const) {
    const value = dark && current.colors[key] === defaults[key] ? darkDefaults[key]! : current.colors[key];
    root.style.setProperty(`--${key}`, value);
  }
  root.style.setProperty("--danger", current.colors.danger);
  root.style.setProperty("--pal-tint", `${current.cardStyle === "full" ? 100 : current.cardStyle === "tint" ? current.tint : 0}%`);
  root.dataset.cardStyle = current.cardStyle;
}

if (typeof document !== "undefined") applyPalette(defaultPalette());

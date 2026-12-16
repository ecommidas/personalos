import { useState } from "react";

const KIND_ORDER: Record<string, number> = { valuable: 0, neutral: 1, distracting: 2 };
export const cmpName = (a: string, b: string) => a.localeCompare(b, "vi", { sensitivity: "base" });
export const cmpKind = (a: string, b: string) => (KIND_ORDER[a] ?? 9) - (KIND_ORDER[b] ?? 9);

/** Giá trị lưu trong localStorage (nhớ lựa chọn sắp xếp giữa các lần mở). */
export function usePersisted<T extends string>(key: string, def: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key) as T | null;
      return s && allowed.includes(s) ? s : def;
    } catch {
      return def;
    }
  });
  return [v, (n: T) => { setV(n); try { localStorage.setItem(key, n); } catch { /* bỏ qua */ } }];
}

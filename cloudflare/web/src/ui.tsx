import { type CSSProperties, type ReactNode, useEffect } from "react";

const PATHS: Record<string, string> = {
  calendar: "M4 6.5h12M6 3.5v3M14 3.5v3M4.5 5h11a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  clock: "M10 5.5V10l3 2M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z",
  subtasks: "M4 5.5l1.5 1.5L8 4.5M4 11.5L5.5 13 8 10.5M10.5 6h6M10.5 12h6",
  more: "M5 10h.01M10 10h.01M15 10h.01",
  search: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM14 14l3.5 3.5",
  plus: "M10 4v12M4 10h12",
  chevron: "M7 5l5 5-5 5",
  close: "M5 5l10 10M15 5L5 15",
  note: "M5 4h10M5 8h10M5 12h6",
  today: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM6.8 10.2l2.4 2.4 4-4.4",
  list: "M7 5.5h9M7 10h9M7 14.5h9M3.5 5.5h.01M3.5 10h.01M3.5 14.5h.01",
  board: "M3.5 4.5h4v11h-4zM8.5 4.5h4v7h-4zM13.5 4.5h3v9h-3z",
};

export function Icon({ name, size = 14 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg className="ico" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true"><path d={PATHS[name]} /></svg>
  );
}

/** Nút tròn đánh dấu hoàn thành. */
export function CheckCircle({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className={`cc${checked ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); onChange(); }}>
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M7.5 12.4l3.2 3.2 5.8-6.4" /></svg>
    </button>
  );
}

export function Tag({ name, color }: { name: string; color: string | null }) {
  return <span className="tag" style={{ "--c": color ?? "#9aa7a3" } as CSSProperties}>{name}</span>;
}

export function Progress({ done, total, tone }: { done: number; total: number; tone?: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return <span className={`prog ${tone ?? ""}`} role="img" aria-label={`${pct}%`}><i style={{ width: `${pct}%` }} /></span>;
}

/** Khung trượt từ dưới lên (menu chọn, hành động). Đóng khi chạm nền hoặc nhấn Esc. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="sheet mini" onClick={(e) => e.stopPropagation()}>
        <div className="grab" aria-hidden="true" />
        <h3 className="sheet-title">{title}</h3>
        {children}
      </div>
    </div>
  );
}

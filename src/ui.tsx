import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Nút tròn đánh dấu hoàn thành (kiểu Asana). */
export function CheckCircle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className={`cc${checked ? " on" : ""}`}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      onDoubleClick={(e) => e.stopPropagation()} draggable={false}>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="8.5" /><path d="M6.2 10.4l2.7 2.7 5-5.6" /></svg>
    </button>
  );
}

/** Nhãn chủ đề màu nhạt. */
export function Tag({ name, color }: { name: string; color: string }) {
  return <span className="tag" style={{ "--c": color } as CSSProperties}>{name}</span>;
}

const ICONS: Record<string, string> = {
  filter: "M3 5h14M6 10h8M9 15h2",
  sort: "M6 4v12M6 16l-3-3M6 16l3-3M14 16V4M14 4l-3 3M14 4l3 3",
  options: "M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4",
  search: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM14 14l3.5 3.5",
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="ico" viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}

/** Nút thanh công cụ mở bảng nhỏ; đóng khi bấm ra ngoài hoặc nhấn Esc. */
export function Popover({ trigger, children, active = false, align = "left", label }: {
  trigger: ReactNode; children: ReactNode; active?: boolean; align?: "left" | "right"; label: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="pop" ref={ref}>
      <button type="button" className={`tbtn${active ? " active" : ""}`} aria-haspopup="true" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>{trigger}</button>
      {open && <div className={`pop-panel ${align}`} role="dialog" aria-label={label}>{children}</div>}
    </div>
  );
}

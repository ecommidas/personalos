import { useEffect, useMemo, useRef, useState } from "react";
import { api, type TaskCard } from "./api";
import { addDays, fromYmd, startOfWeek, toYmd } from "./dates";
import { isOverdue, type FlowProps } from "./flow";

const LEFT = 250; // độ rộng cột tên việc (px)
const DAY_MS = 86_400_000;
const ZOOMS = [["day", "Ngày", 40], ["week", "Tuần", 18], ["month", "Tháng", 7]] as const;
type Zoom = (typeof ZOOMS)[number][0];
type Mode = "move" | "start" | "end";
type Drag = { id: string; mode: Mode; x0: number; delta: number; moved: boolean };

const dayIdx = (origin: Date, ymd: string) => Math.round((fromYmd(ymd).getTime() - origin.getTime()) / DAY_MS);

/** Khoảng ngày của việc: bắt đầu → hạn; thiếu một đầu thì lấy đầu còn lại, rồi đến ngày lên lịch. */
function rangeOf(t: TaskCard): [string, string] | null {
  const s = t.start_date ?? t.due_date ?? t.planned_date;
  const e = t.due_date ?? t.start_date ?? t.planned_date;
  return s && e ? [s, e] : null;
}

function applyDrag(s: number, e: number, mode: Mode, d: number): [number, number] {
  if (mode === "move") return [s + d, e + d];
  if (mode === "start") return [Math.min(s + d, e), e];
  return [s, Math.max(e + d, s)];
}

/** Timeline (Gantt): thanh theo ngày bắt đầu → hạn; kéo thân thanh để dời, kéo hai đầu để đổi ngày bắt đầu/hạn. */
export default function TimelineView({ cards, today, onOpen, onToggle, run }: FlowProps) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const px = ZOOMS.find((z) => z[0] === zoom)![2];

  const { origin, days, groups } = useMemo(() => {
    const t0 = fromYmd(today);
    let lo = addDays(t0, -14);
    let hi = addDays(t0, 60);
    for (const c of cards) {
      const r = rangeOf(c);
      if (!r) continue;
      const [a, b] = [fromYmd(r[0]), fromYmd(r[1])];
      if (a < lo) lo = a;
      if (b > hi) hi = b;
    }
    const origin = startOfWeek(addDays(lo, -7));
    const days = Math.min(900, Math.max(56, Math.round((hi.getTime() - origin.getTime()) / DAY_MS) + 14));
    const start = (c: TaskCard) => { const r = rangeOf(c); return r ? dayIdx(origin, r[0]) : 1e9; };
    const by = new Map<string, TaskCard[]>();
    for (const c of cards) { const l = by.get(c.section); if (l) l.push(c); else by.set(c.section, [c]); }
    const names = [...by.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "vi")));
    const groups = names.map((name) => ({ name, items: by.get(name)!.slice().sort((a, b) => start(a) - start(b) || a.sort_order - b.sort_order) }));
    return { origin, days, groups };
  }, [cards, today]);

  const todayIdx = dayIdx(origin, today);
  const scrollToToday = () => { if (scroller.current) scroller.current.scrollLeft = Math.max(0, todayIdx * px - 120); };
  useEffect(scrollToToday, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const months = useMemo(() => {
    const out: { label: string; n: number }[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(origin, i);
      const label = `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`;
      if (out.length && out[out.length - 1].label === label) out[out.length - 1].n++; else out.push({ label, n: 1 });
    }
    return out;
  }, [origin, days]);

  const commit = (t: TaskCard, mode: Mode, delta: number) => {
    const r = rangeOf(t);
    if (!r || delta === 0) return;
    const [s, e] = applyDrag(dayIdx(origin, r[0]), dayIdx(origin, r[1]), mode, delta);
    const [sY, eY] = [toYmd(addDays(origin, s)), toYmd(addDays(origin, e))];
    // Việc chỉ có ngày lên lịch: dời thân thanh = đổi ngày lên lịch, để Lịch và Timeline khớp nhau.
    if (mode === "move" && !t.start_date && !t.due_date) run(() => api.moveTask(t.id, sY));
    else run(() => api.setTaskDates(t.id, sY, eY));
  };

  const gridStep = px >= 40 ? px : px * 7;
  const trackW = days * px;
  const dated = cards.filter((c) => rangeOf(c)).length;

  return (
    <div className="tl-wrap">
      <div className="tl-bar-top">
        <div className="seg-btns" role="tablist" aria-label="Thang thời gian">
          {ZOOMS.map(([z, l]) => (
            <button key={z} role="tab" aria-selected={zoom === z} className={zoom === z ? "chipbtn on" : "chipbtn"} onClick={() => setZoom(z)}>{l}</button>
          ))}
        </div>
        <button className="chipbtn" onClick={scrollToToday}>Hôm nay</button>
        <small>{dated}/{cards.length} việc có ngày. Việc chưa có ngày: bấm vào dòng thời gian để đặt lịch.</small>
      </div>

      <div className="tl-scroll" ref={scroller}>
        <div className="tl-inner" style={{ width: LEFT + trackW }}>
          <div className="tl-head">
            <div className="tl-label tl-corner" />
            <div style={{ width: trackW }}>
              <div className="tl-months">
                {months.map((m, i) => <span key={i} style={{ width: m.n * px }}>{m.n * px > 70 ? m.label : ""}</span>)}
              </div>
              {px >= 18 && (
                <div className="tl-days">
                  {Array.from({ length: days }, (_, i) => {
                    const d = addDays(origin, i);
                    const show = px >= 40 || i % 7 === 0;
                    return <span key={i} style={{ width: px }} className={d.getDay() === 0 || d.getDay() === 6 ? "we" : ""}>{show ? d.getDate() : ""}</span>;
                  })}
                </div>
              )}
            </div>
          </div>

          {todayIdx >= 0 && todayIdx < days && <div className="tl-today" style={{ left: LEFT + todayIdx * px + px / 2 }} aria-hidden />}

          {groups.map(({ name, items }) => (
            <div key={name || "_"}>
              <div className="tl-sec"><span>{name || "Chưa phân section"}</span></div>
              {items.map((t) => {
                const r = rangeOf(t);
                let s = r ? dayIdx(origin, r[0]) : 0;
                let e = r ? dayIdx(origin, r[1]) : 0;
                if (r && drag?.id === t.id && drag.delta !== 0) [s, e] = applyDrag(s, e, drag.mode, drag.delta);
                const overdue = isOverdue(t, today);
                return (
                  <div key={t.id} className={`tl-row${t.done ? " done" : ""}`}>
                    <div className="tl-label">
                      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onChange={(e) => onToggle(t.id, e.target.checked)} />
                      <button className="ltitle" onClick={() => onOpen(t.id)} title={t.title}>{t.title}</button>
                    </div>
                    <div
                      className="tl-track"
                      style={{ width: trackW, backgroundSize: `${gridStep}px 100%` }}
                      onClick={r ? undefined : (ev) => {
                        const x = ev.clientX - ev.currentTarget.getBoundingClientRect().left;
                        const day = toYmd(addDays(origin, Math.floor(x / px)));
                        run(() => api.setTaskDates(t.id, day, day));
                      }}
                      title={r ? undefined : "Bấm để đặt ngày bắt đầu và hạn là ngày này"}
                    >
                      {r && (
                        <div
                          className={`tl-bar${overdue ? " overdue" : ""}`}
                          style={{ left: s * px, width: Math.max(px, (e - s + 1) * px), background: t.color ?? "var(--accent)" }}
                          role="button"
                          tabIndex={0}
                          title={`${t.title}: ${toYmd(addDays(origin, s))} → ${toYmd(addDays(origin, e))}`}
                          onKeyDown={(ev) => ev.key === "Enter" && onOpen(t.id)}
                          onPointerDown={(ev) => {
                            if (ev.button !== 0) return;
                            ev.currentTarget.setPointerCapture(ev.pointerId);
                            const h = (ev.target as HTMLElement).dataset.h as "start" | "end" | undefined;
                            setDrag({ id: t.id, mode: h ?? "move", x0: ev.clientX, delta: 0, moved: false });
                          }}
                          onPointerMove={(ev) => {
                            if (drag?.id !== t.id) return;
                            const dx = ev.clientX - drag.x0;
                            const delta = Math.round(dx / px);
                            if (delta !== drag.delta || (!drag.moved && Math.abs(dx) > 3)) setDrag({ ...drag, delta, moved: drag.moved || Math.abs(dx) > 3 });
                          }}
                          onPointerUp={() => {
                            if (drag?.id !== t.id) return;
                            const d = drag;
                            setDrag(null);
                            if (!d.moved) onOpen(t.id); else commit(t, d.mode, d.delta);
                          }}
                          onPointerCancel={() => setDrag(null)}
                        >
                          <i className="tl-h l" data-h="start" />
                          <i className="tl-h r" data-h="end" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          {cards.length === 0 && <p className="empty" style={{ padding: 16 }}>Không có việc nào khớp bộ lọc.</p>}
        </div>
      </div>
    </div>
  );
}

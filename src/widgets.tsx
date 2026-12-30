import type { Block, CatTotal, GoalRow, Metrics, SiteTotal } from "./api";
import type { ProjectTime } from "./projectDashboard";
import { fmtDuration, fmtTime } from "./format";

export function CatChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="catchip">
      <i style={{ background: color }} />
      {name}
    </span>
  );
}

export function Donut({ items, total }: { items: CatTotal[]; total: number }) {
  const R = 70;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 180 180" className="donut" role="img" aria-label="Phân bổ thời gian theo nhóm">
        <circle cx="90" cy="90" r={R} fill="none" stroke="var(--line)" strokeWidth="22" />
        {total > 0 &&
          items.map((it) => {
            const len = (it.ms / total) * C;
            const el = (
              <circle
                key={it.category_id ?? "none"}
                cx="90"
                cy="90"
                r={R}
                fill="none"
                stroke={it.color}
                strokeWidth="22"
                strokeDasharray={`${len} ${C - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 90 90)"
              />
            );
            offset += len;
            return el;
          })}
        <text x="90" y="88" textAnchor="middle" className="donut-total">{fmtDuration(total)}</text>
        <text x="90" y="108" textAnchor="middle" className="donut-sub">Tổng</text>
      </svg>
      <ul className="legend">
        {items.map((it) => (
          <li key={it.category_id ?? "none"}>
            <i style={{ background: it.color }} />
            <span>{it.name}</span>
            <b>{fmtDuration(it.ms)} <small>({total > 0 ? Math.round((it.ms / total) * 100) : 0}%)</small></b>
          </li>
        ))}
      </ul>
    </div>
  );
}

const HOUR = 3600_000;

/** Thanh hoạt động cố định từ 00:00 đến 24:00 của ngày đang xem. */
export function ActivityBar({
  blocks,
  projects,
  dayStart,
  dayEnd,
}: {
  blocks: Block[];
  projects: ProjectTime[];
  dayStart: number;
  dayEnd: number;
}) {
  if (blocks.length === 0) return <p className="empty">Chưa có hoạt động nào trong ngày này.</p>;

  const span = dayEnd - dayStart;
  const colors = new Map(projects.map((p) => [p.name, p.color]));
  const hours = Math.round(span / HOUR);
  const ticks: number[] = [];
  for (let i = 0; i <= hours; i += 3) ticks.push(i);

  return (
    <div>
      <div className="barwrap">
        <div className="axis">
          {ticks.map((i) => (
            <span key={i} style={{ left: `${(i / hours) * 100}%` }}>
              {String(i).padStart(2, "0")}:00
            </span>
          ))}
        </div>
        <div className="track">
          {ticks.slice(1, -1).map((i) => (
            <div key={i} className="gridline" style={{ left: `${(i / hours) * 100}%` }} />
          ))}
          {blocks.map((b, i) => (
            <div
              key={i}
              className="seg"
              style={{
                left: `${((b.start_ms - dayStart) / span) * 100}%`,
                width: `${Math.max(((b.end_ms - b.start_ms) / span) * 100, 0.2)}%`,
                background: colors.get(b.project ?? "Giải trí") ?? "#9aa7a3",
              }}
              title={`${b.project ?? "Giải trí"} · ${b.app_name} · ${b.title || "(không tiêu đề)"} · ${fmtDuration(b.active_ms)}`}
            />
          ))}
        </div>
      </div>
      <ul className="legend row">
        {projects.map((c) => (
          <li key={c.name}>
            <i style={{ background: c.color }} />
            <span>{c.name}</span>
            <b>{fmtDuration(c.ms)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TopSites({ sites }: { sites: SiteTotal[] }) {
  if (sites.length === 0)
    return <p className="empty">Chưa đọc được website nào. Mở một trang trong Chrome rồi đợi vài giây.</p>;
  const max = sites[0].ms;
  return (
    <ul className="sites">
      {sites.map((s) => (
        <li key={s.domain}>
          <span className="site-name" title={s.domain}>{s.domain}</span>
          <span className="site-bar">
            <i style={{ width: `${Math.max((s.ms / max) * 100, 3)}%`, background: s.color }} />
          </span>
          <b>{fmtDuration(s.ms)}</b>
        </li>
      ))}
    </ul>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="x" aria-label="Đóng" onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function GoalBars({ goals }: { goals: GoalRow[] }) {
  if (goals.length === 0) return <p className="empty">Chưa đặt mục tiêu nào. Đặt ở mục Mục tiêu.</p>;
  return (
    <ul className="goalbars">
      {goals.map((g) => {
        const pct = g.target_ms > 0 ? (g.actual_ms / g.target_ms) * 100 : 0;
        const over = g.limit && g.actual_ms > g.target_ms;
        return (
          <li key={g.id}>
            <div className="g-head"><span className="catchip"><i style={{ background: g.color }} />{g.name}</span><small>{g.period === "day" ? "ngày" : "tuần"} · {g.limit ? "tối đa" : "tối thiểu"} {fmtDuration(g.target_ms)}</small></div>
            <span className="progress"><i className={over ? "over" : ""} style={{ width: `${Math.min(100, pct)}%` }} /></span>
            <small className={over ? "down" : ""}>{fmtDuration(g.actual_ms)} ({Math.round(pct)}%){over ? " · vượt giới hạn" : ""}</small>
          </li>
        );
      })}
    </ul>
  );
}

/** Mọi khung giờ tập trung trong ngày (đoạn liên tục ở chủ đề Có giá trị); phiên đủ dài được đánh dấu Deep Work. */
export function FocusWindows({ runs, dayStart, dayEnd }: { runs: Metrics["focus_runs"]; dayStart: number; dayEnd: number }) {
  if (runs.length === 0) return <p className="empty">Chưa có khung giờ tập trung nào (đoạn liên tục từ 10 phút ở nhóm loại “Có giá trị”).</p>;
  const span = dayEnd - dayStart;
  return (
    <div>
      <div className="fstrip" role="img" aria-label="Các khung giờ tập trung trong ngày">
        {runs.map((r, i) => (
          <div
            key={i}
            className={r.deep ? "frun deep" : "frun"}
            style={{ left: `${((r.start_ms - dayStart) / span) * 100}%`, width: `${Math.max(((r.end_ms - r.start_ms) / span) * 100, 0.4)}%` }}
            title={`${fmtTime(r.start_ms)} – ${fmtTime(r.end_ms)} · ${fmtDuration(r.ms)}${r.deep ? " · Deep Work" : ""}`}
          />
        ))}
      </div>
      <div className="fstrip-axis">{[0, 6, 12, 18, 24].map((h) => <span key={h} style={{ left: `${(h / 24) * 100}%` }}>{String(h).padStart(2, "0")}</span>)}</div>
      <ul className="flist">
        {runs.map((r, i) => (
          <li key={i}>
            <b>{fmtTime(r.start_ms)} – {fmtTime(r.end_ms)}</b>
            <span>{fmtDuration(r.ms)}</span>
            {r.deep ? <span className="badge deep">Deep Work</span> : <span className="badge">Tập trung</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

import type { Block, CatTotal } from "./api";
import { fmtDuration } from "./format";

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
            <b>{total > 0 ? Math.round((it.ms / total) * 100) : 0}%</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

const HOUR = 3600_000;

export function ActivityBar({ blocks, cats }: { blocks: Block[]; cats: CatTotal[] }) {
  if (blocks.length === 0) return <p className="empty">Chưa có hoạt động nào trong ngày này.</p>;

  const first = new Date(blocks[0].start_ms);
  const startMs = new Date(first.getFullYear(), first.getMonth(), first.getDate(), first.getHours()).getTime();
  const lastEnd = blocks[blocks.length - 1].end_ms;
  let endMs = Math.ceil((lastEnd - startMs) / HOUR) * HOUR + startMs;
  if (endMs - startMs < 2 * HOUR) endMs = startMs + 2 * HOUR;
  const span = endMs - startMs;
  const hours = Math.round(span / HOUR);
  const step = hours > 12 ? 3 : hours > 6 ? 2 : 1;
  const ticks: number[] = [];
  for (let i = 0; i <= hours; i += step) ticks.push(i);

  return (
    <div>
      <div className="axis">
        {ticks.map((i) => (
          <span key={i} style={{ left: `${(i / hours) * 100}%` }}>
            {String(new Date(startMs + i * HOUR).getHours()).padStart(2, "0")}:00
          </span>
        ))}
      </div>
      <div className="track">
        {blocks.map((b, i) => (
          <div
            key={i}
            className="seg"
            style={{
              left: `${((b.start_ms - startMs) / span) * 100}%`,
              width: `${Math.max(((b.end_ms - b.start_ms) / span) * 100, 0.25)}%`,
              background: b.color,
            }}
            title={`${b.app_name} · ${b.title || "(không tiêu đề)"} · ${fmtDuration(b.active_ms)}`}
          />
        ))}
      </div>
      <ul className="legend row">
        {cats.map((c) => (
          <li key={c.category_id ?? "none"}>
            <i style={{ background: c.color }} />
            <span>{c.name}</span>
            <b>{fmtDuration(c.ms)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

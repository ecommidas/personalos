import { useState } from "react";
import type { GoalRow } from "./api";
import { fmtDuration } from "./format";

const KEY = "pos.goalchart.hidden";
const loadHidden = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const H = 170;

/** Mục tiêu so với thực tế: mỗi cột là mục tiêu của một nhóm, phần tô bên trong là thời gian thực tế. */
export default function GoalChart({ goals, goGoals }: { goals: GoalRow[]; goGoals: () => void }) {
  const [period, setPeriod] = useState<"day" | "week">("day");
  const [hidden, setHidden] = useState<string[]>(loadHidden);
  const [open, setOpen] = useState(false);

  const all = goals.filter((g) => g.period === period && g.target_ms > 0);
  const cols = all.filter((g) => !hidden.includes(g.category_id));
  const scale = Math.max(...cols.map((g) => Math.max(g.target_ms, g.actual_ms)), 1);

  const toggle = (cid: string) => {
    const next = hidden.includes(cid) ? hidden.filter((x) => x !== cid) : [...hidden, cid];
    setHidden(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* bỏ qua */ }
  };

  return (
    <div>
      <div className="gva-bar">
        <div className="seg-btns">
          <button className={period === "day" ? "chipbtn on" : "chipbtn"} onClick={() => setPeriod("day")}>Ngày</button>
          <button className={period === "week" ? "chipbtn on" : "chipbtn"} onClick={() => setPeriod("week")}>Tuần</button>
        </div>
        {all.length > 0 && (
          <div className="pick">
            <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>Chọn cột ({cols.length}/{all.length})</button>
            {open && (
              <div className="pickmenu" role="group" aria-label="Chọn các cột hiển thị">
                {all.map((g) => (
                  <label key={g.id}>
                    <input type="checkbox" checked={!hidden.includes(g.category_id)} onChange={() => toggle(g.category_id)} />
                    <span className="catchip"><i style={{ background: g.color }} />{g.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {all.length === 0 ? (
        <p className="empty">
          Chưa đặt mục tiêu {period === "day" ? "ngày" : "tuần"} nào. <button className="link" onClick={goGoals}>Đặt mục tiêu</button>
        </p>
      ) : cols.length === 0 ? (
        <p className="empty">Đã ẩn hết các cột. Bấm “Chọn cột” để hiển thị lại.</p>
      ) : (
        <>
          <div className="gva" role="img" aria-label="Mục tiêu so với thực tế theo nhóm">
            {cols.map((g) => {
              const th = (g.target_ms / scale) * H;
              const fill = (Math.min(g.actual_ms, g.target_ms) / scale) * H;
              const extra = (Math.max(0, g.actual_ms - g.target_ms) / scale) * H;
              const pct = Math.round((g.actual_ms / g.target_ms) * 100);
              const over = g.limit && g.actual_ms > g.target_ms;
              return (
                <div key={g.id} className="gva-col" title={`${g.name}: ${fmtDuration(g.actual_ms)} / ${g.target_ms ? fmtDuration(g.target_ms) : ""} (${pct}%)${g.limit ? " · giới hạn tối đa" : ""}`}>
                  <div className={`gva-pct${over ? " over" : ""}`}>{pct}%</div>
                  <div className="gva-plot" style={{ height: H }}>
                    {extra > 0 && <div className={`gva-extra ${over ? "over" : "ok"}`} style={{ height: extra, bottom: th }} />}
                    <div className="gva-track" style={{ height: th, borderColor: g.color }}>
                      <div className="gva-fill" style={{ height: fill, background: over ? "var(--danger)" : g.color }} />
                    </div>
                  </div>
                  <div className="gva-name">{g.name}</div>
                  <small className="gva-val">{fmtDuration(g.actual_ms)} / {fmtDuration(g.target_ms)}</small>
                </div>
              );
            })}
          </div>
          <p className="hint">Viền cột = mục tiêu, phần tô = thực tế. Vượt mục tiêu tối thiểu hiện phần nhạt phía trên cột; vượt giới hạn tối đa (nhóm xao nhãng) hiện màu đỏ.</p>
        </>
      )}
    </div>
  );
}

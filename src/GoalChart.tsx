import { useState } from "react";
import type { GoalRow } from "./api";
import { fmtDuration } from "./format";
import { projectRankColor, sortProjectsByRank } from "./projectDashboard";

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

/** Mục tiêu so với thực tế theo Project: phần tô là thời gian hoạt động được nhận diện cho Project. */
export default function GoalChart({ goals, ranks, goGoals }: { goals: GoalRow[]; ranks: Record<string, number>; goGoals: () => void }) {
  const [period, setPeriod] = useState<"day" | "week">("day");
  const [hidden, setHidden] = useState<string[]>(loadHidden);
  const [open, setOpen] = useState(false);

  const all = sortProjectsByRank(goals.filter((g) => g.period === period && g.target_ms > 0), ranks);
  const cols = all.filter((g) => !hidden.includes(g.id));
  const scale = Math.max(...cols.map((g) => Math.max(g.target_ms, g.actual_ms)), 1);

  const toggle = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id];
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
                    <input type="checkbox" checked={!hidden.includes(g.id)} onChange={() => toggle(g.id)} />
                    <span className="catchip"><i style={{ background: projectRankColor(ranks[g.project_name || g.name] ?? 5) }} />{g.name}</span>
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
          <div className="gva" role="img" aria-label="Mục tiêu so với thực tế theo Project">
            {cols.map((g) => {
              const color = projectRankColor(ranks[g.project_name || g.name] ?? 5);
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
                    <div className="gva-track" style={{ height: th, borderColor: color }}>
                      <div className="gva-fill" style={{ height: fill, background: over ? "var(--danger)" : color }} />
                    </div>
                  </div>
                  <div className="gva-name">{g.name}</div>
                  <small className="gva-val">{fmtDuration(g.actual_ms)} / {fmtDuration(g.target_ms)}</small>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, errText, type Category, type Device, type GoalRow } from "./api";
import { fmtDuration } from "./format";

type Draft = { day: string; week: string };
const toHours = (ms: number | undefined) => (ms ? String(Math.round((ms / 3600000) * 100) / 100) : "");
const toMinutes = (h: string) => Math.round((Number(h.replace(",", ".")) || 0) * 60);

function Bar({ g }: { g: GoalRow | undefined }) {
  if (!g) return <span className="sub">Chưa đặt</span>;
  const pct = g.target_ms > 0 ? (g.actual_ms / g.target_ms) * 100 : 0;
  const over = g.limit && g.actual_ms > g.target_ms;
  return (
    <div className="gbar">
      <span className="progress"><i className={over ? "over" : ""} style={{ width: `${Math.min(100, pct)}%` }} /></span>
      <small className={over ? "down" : ""}>
        {fmtDuration(g.actual_ms)} / {fmtDuration(g.target_ms)} ({Math.round(pct)}%){g.limit ? (over ? " · vượt giới hạn" : " · trong giới hạn") : ""}
      </small>
    </div>
  );
}

export default function GoalsPage({ day, scope, onChanged, notify }: { day: { goals: GoalRow[]; goal_percent: number | null } | null; scope: Device; onChanged: () => void; notify: (m: string) => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  useEffect(() => { api.categories().then(setCats); }, []);

  const goal = (cid: string, period: "day" | "week") => day?.goals.find((g) => g.category_id === cid && g.period === period);
  const val = (c: Category, period: "day" | "week") => draft[c.id]?.[period] ?? toHours(goal(c.id, period)?.target_ms);
  const set = (c: Category, period: "day" | "week", v: string) =>
    setDraft((d) => ({ ...d, [c.id]: { day: val(c, "day"), week: val(c, "week"), [period]: v } }));

  const save = async (c: Category) => {
    try {
      for (const period of ["day", "week"] as const) {
        if (draft[c.id]?.[period] === undefined) continue;
        await api.setGoal({ category_id: c.id, period, target_minutes: toMinutes(draft[c.id][period]), scope });
      }
      setDraft((d) => { const n = { ...d }; delete n[c.id]; return n; });
      notify(`Đã lưu mục tiêu ${c.name}`);
      onChanged();
    } catch (e) {
      notify(errText(e));
    }
  };

  return (
    <section className="panel">
      <h2>Mục tiêu thời gian {scope === "ios" ? "(iPhone)" : "(Windows)"}</h2>
      <p className="hint">
        Đặt số giờ mong muốn cho từng nhóm mỗi ngày hoặc mỗi tuần (thứ Hai đến Chủ nhật). Nhóm loại “Xao nhãng” là <b>giới hạn tối đa</b>, các nhóm khác là <b>mức tối thiểu</b>.
        Để trống hoặc 0 để bỏ mục tiêu. Tiến độ bên dưới tính theo ngày đang chọn ở góc trên. Mục tiêu của Windows và iPhone được đặt riêng.
      </p>
      <table className="rules goals">
        <thead><tr><th>Nhóm</th><th>Mỗi ngày (giờ)</th><th>Tiến độ ngày</th><th>Mỗi tuần (giờ)</th><th>Tiến độ tuần</th><th /></tr></thead>
        <tbody>
          {cats.map((c) => (
            <tr key={c.id}>
              <td><span className="catchip"><i style={{ background: c.color }} />{c.name}</span> {c.kind === "distracting" && <span className="tag">giới hạn tối đa</span>}</td>
              <td><input type="number" min={0} step={0.25} value={val(c, "day")} onChange={(e) => set(c, "day", e.target.value)} aria-label={`Mục tiêu ngày ${c.name}`} /></td>
              <td><Bar g={goal(c.id, "day")} /></td>
              <td><input type="number" min={0} step={0.5} value={val(c, "week")} onChange={(e) => set(c, "week", e.target.value)} aria-label={`Mục tiêu tuần ${c.name}`} /></td>
              <td><Bar g={goal(c.id, "week")} /></td>
              <td className="act">{draft[c.id] && <button className="primary" onClick={() => save(c)}>Lưu</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {day?.goal_percent != null && <p className="hint">Tiến độ mục tiêu ngày: <b>{Math.round(day.goal_percent)}%</b> (chỉ tính các mục tiêu tối thiểu).</p>}
    </section>
  );
}

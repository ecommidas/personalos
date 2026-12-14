import { useState } from "react";
import { api, errText, KIND_LABEL, type Category, type Device, type GoalRow } from "./api";
import { fmtDuration } from "./format";
import { Modal } from "./widgets";

type Period = "day" | "week";
const PERIODS = ["day", "week"] as const;
const toHours = (ms: number | undefined) => (ms ? String(Math.round((ms / 3600000) * 100) / 100) : "");
const toMinutes = (h: string) => Math.round((Number(h.replace(",", ".")) || 0) * 60);

function Bar({ g }: { g: GoalRow | undefined }) {
  if (!g) return null;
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

type Props = {
  cats: Category[];
  day: { goals: GoalRow[]; goal_percent: number | null } | null;
  scope: Device;
  dateLabel: string;
  reload: () => void;
  notify: (m: string) => void;
};

export default function TopicsTab({ cats, day, scope, dateLabel, reload, notify }: Props) {
  const [hours, setHours] = useState<Record<string, Partial<Record<Period, string>>>>({});
  const [edits, setEdits] = useState<Record<string, Partial<Category>>>({});
  const [adding, setAdding] = useState({ name: "", color: "#4f8cff", kind: "neutral" });
  const [del, setDel] = useState<Category | null>(null);
  const [target, setTarget] = useState<string>("");

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };
  const val = <K extends keyof Category>(c: Category, k: K): Category[K] => (edits[c.id]?.[k] ?? c[k]) as Category[K];
  const set = (id: string, p: Partial<Category>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...p } }));

  const goal = (cid: string, p: Period) => day?.goals.find((g) => g.category_id === cid && g.period === p);

  const save = (c: Category) => run(async () => {
    if (edits[c.id]) {
      await api.saveCategory({ id: c.id, name: val(c, "name"), color: val(c, "color"), kind: val(c, "kind") });
      setEdits((e) => { const n = { ...e }; delete n[c.id]; return n; });
    }
    for (const p of PERIODS) {
      const h = hours[c.id]?.[p];
      if (h !== undefined) await api.setGoal({ category_id: c.id, period: p, target_minutes: toMinutes(h), scope });
    }
    setHours((d) => { const n = { ...d }; delete n[c.id]; return n; });
    notify("Đã lưu chủ đề");
    reload();
  });

  return (
    <div>
      <p className="hint">Loại chủ đề dùng để tính chỉ số Focus Time và Distraction ở bước sau: <b>Có giá trị</b> (làm việc, học), <b>Trung tính</b>, <b>Xao nhãng</b>.</p>
      <p className="hint">
        Thời gian mỗi ngày / mỗi tuần (thứ Hai đến Chủ nhật) tính bằng giờ, đặt riêng cho {scope === "ios" ? "iPhone" : "Windows"}. Chủ đề “Xao nhãng” là <b>giới hạn tối đa</b>, chủ đề khác là <b>mức tối thiểu</b>.
        Để trống hoặc 0 để bỏ. Tiến độ tính theo {dateLabel}.
      </p>
      <table className="rules topics">
        <thead><tr><th>Màu</th><th>Tên chủ đề</th><th>Loại</th><th className="n">Số quy tắc</th><th>Giờ mỗi ngày</th><th>Giờ mỗi tuần</th><th /></tr></thead>
        <tbody>
          {cats.map((c) => (
            <tr key={c.id}>
              <td><input type="color" value={val(c, "color")} aria-label="Màu" onChange={(e) => set(c.id, { color: e.target.value })} /></td>
              <td><input value={val(c, "name")} onChange={(e) => set(c.id, { name: e.target.value })} /></td>
              <td>
                <select value={val(c, "kind")} onChange={(e) => set(c.id, { kind: e.target.value })}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </td>
              <td className="n">{c.rule_count}</td>
              {PERIODS.map((p) => (
                <td key={p} className="hrs">
                  <input type="number" min={0} step={p === "day" ? 0.25 : 0.5} value={hours[c.id]?.[p] ?? toHours(goal(c.id, p)?.target_ms)} aria-label={`Giờ mỗi ${p === "day" ? "ngày" : "tuần"} cho ${c.name}`} onChange={(e) => setHours((d) => ({ ...d, [c.id]: { ...d[c.id], [p]: e.target.value } }))} />
                  <Bar g={goal(c.id, p)} />
                </td>
              ))}
              <td className="act">
                {(edits[c.id] || hours[c.id]) && <button className="link" onClick={() => save(c)}>Lưu</button>}
                <button className="link danger" onClick={() => { setDel(c); setTarget(cats.find((x) => x.id !== c.id)?.id ?? ""); }}>Xóa</button>
              </td>
            </tr>
          ))}
          <tr className="newrow">
            <td><input type="color" value={adding.color} aria-label="Màu chủ đề mới" onChange={(e) => setAdding({ ...adding, color: e.target.value })} /></td>
            <td><input placeholder="Tên chủ đề mới (ví dụ: NFT WL)" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></td>
            <td>
              <select value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value })}>
                {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </td>
            <td />
            <td colSpan={2} className="sub">Thêm chủ đề trước, rồi nhập giờ</td>
            <td className="act">
              <button className="primary" onClick={() => run(async () => { await api.saveCategory(adding); setAdding({ ...adding, name: "" }); notify("Đã thêm chủ đề"); reload(); })}>Thêm</button>
            </td>
          </tr>
        </tbody>
      </table>
      {day?.goal_percent != null && <p className="hint">Tiến độ mục tiêu ngày: <b>{Math.round(day.goal_percent)}%</b> (chỉ tính các mục tiêu tối thiểu).</p>}

      {del && (
        <Modal title={`Xóa chủ đề “${del.name}”`} onClose={() => setDel(null)}>
          <p>Chủ đề này có {del.rule_count} quy tắc. Chọn nơi chuyển các quy tắc và những lần sửa tay sang:</p>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {cats.filter((c) => c.id !== del.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">Không chuyển: xóa luôn các quy tắc đó</option>
          </select>
          <div className="actions">
            <button className="primary" onClick={() => run(async () => { await api.deleteCategory(del.id, target || null); setDel(null); notify("Đã xóa chủ đề"); reload(); })}>Xóa chủ đề</button>
            <button onClick={() => setDel(null)}>Hủy</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

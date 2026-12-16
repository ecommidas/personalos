import { useState } from "react";
import { api, errText, KIND_LABEL, type Category, type Device, type GoalRow } from "./api";
import { cmpKind, cmpName, usePersisted } from "./sorting";
import { Modal } from "./widgets";

type GoalDraft = { day?: string };
const toHours = (ms: number | undefined) => (ms ? String(Math.round((ms / 3600000) * 100) / 100) : "");
const toMinutes = (h: string) => Math.round((Number(h.replace(",", ".")) || 0) * 60);

export default function CategoriesTab({
  cats,
  goals,
  scope,
  reload,
  notify,
}: {
  cats: Category[];
  goals: GoalRow[];
  scope: Device;
  reload: () => void;
  notify: (m: string) => void;
}) {
  const [edits, setEdits] = useState<Record<string, Partial<Category>>>({});
  const [gd, setGd] = useState<Record<string, GoalDraft>>({});
  const [adding, setAdding] = useState({ name: "", color: "#4f8cff", kind: "neutral" });
  const [del, setDel] = useState<Category | null>(null);
  const [target, setTarget] = useState<string>("");
  const [sort, setSort] = usePersisted<"name" | "kind">("pos.sort.themes", "name", ["name", "kind"]);
  const sorted = [...cats].sort((a, b) => (sort === "kind" ? cmpKind(a.kind, b.kind) || cmpName(a.name, b.name) : cmpName(a.name, b.name)));

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };
  const val = <K extends keyof Category>(c: Category, k: K): Category[K] => (edits[c.id]?.[k] ?? c[k]) as Category[K];
  const set = (id: string, p: Partial<Category>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...p } }));
  const goalMs = (cid: string) => goals.find((g) => g.category_id === cid && g.period === "day")?.target_ms;
  const gval = (c: Category) => gd[c.id]?.day ?? toHours(goalMs(c.id));
  const gset = (id: string, p: GoalDraft) => setGd((d) => ({ ...d, [id]: { ...d[id], ...p } }));
  const dirty = (c: Category) => !!edits[c.id] || !!gd[c.id];

  const save = (c: Category) =>
    run(async () => {
      if (edits[c.id]) await api.saveCategory({ id: c.id, name: val(c, "name"), color: val(c, "color"), kind: val(c, "kind") });
      const v = gd[c.id]?.day;
      if (v !== undefined) await api.setGoal({ category_id: c.id, period: "day", target_minutes: toMinutes(v), scope });
      setEdits((e) => { const n = { ...e }; delete n[c.id]; return n; });
      setGd((d) => { const n = { ...d }; delete n[c.id]; return n; });
      notify("Đã lưu nhóm");
      reload();
    });

  return (
    <div>
      <p className="hint">
        Loại dùng để tính Focus Time và Xao nhãng: <b>Có giá trị</b> (làm việc, học), <b>Trung tính</b>, <b>Xao nhãng</b>.
        Thời gian mỗi ngày là mục tiêu cho <b>{scope === "ios" ? "iPhone" : "Windows"}</b> (đổi thiết bị ở thanh bên để đặt cho thiết bị kia);
        mục tiêu tuần tự tính bằng <b>mục tiêu ngày × 7</b> (theo thiết lập gần nhất). Nhóm loại Xao nhãng là <b>giới hạn tối đa</b>, các loại khác là <b>mức tối thiểu</b>. Để trống hoặc 0 để bỏ.
      </p>
      <div className="toolbar">
        <label className="inl">Sắp xếp theo
          <select value={sort} onChange={(e) => setSort(e.target.value as "name" | "kind")} aria-label="Sắp xếp nhóm">
            <option value="name">Tên nhóm</option>
            <option value="kind">Loại</option>
          </select>
        </label>
      </div>
      <table className="rules themes">
        <thead>
          <tr><th>Màu</th><th>Nhóm</th><th>Loại</th><th className="n">Mỗi ngày (giờ)</th><th className="n">Quy tắc</th><th /></tr>
        </thead>
        <tbody>
          {sorted.map((c) => (
            <tr key={c.id}>
              <td><input type="color" value={val(c, "color")} aria-label="Màu" onChange={(e) => set(c.id, { color: e.target.value })} /></td>
              <td><input value={val(c, "name")} onChange={(e) => set(c.id, { name: e.target.value })} aria-label="Tên nhóm" /></td>
              <td>
                <select value={val(c, "kind")} onChange={(e) => set(c.id, { kind: e.target.value })}>
                  {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </td>
              <td className="n"><input type="number" min={0} step={0.25} value={gval(c)} placeholder={val(c, "kind") === "distracting" ? "tối đa" : "tối thiểu"} onChange={(e) => gset(c.id, { day: e.target.value })} aria-label={`Thời gian mỗi ngày: ${c.name}`} /></td>
              <td className="n">{c.rule_count}</td>
              <td className="act">
                {dirty(c) && <button className="link" onClick={() => save(c)}>Lưu</button>}
                <button className="link danger" onClick={() => { setDel(c); setTarget(cats.find((x) => x.id !== c.id)?.id ?? ""); }}>Xóa</button>
              </td>
            </tr>
          ))}
          <tr className="newrow">
            <td><input type="color" value={adding.color} aria-label="Màu nhóm mới" onChange={(e) => setAdding({ ...adding, color: e.target.value })} /></td>
            <td><input placeholder="Tên nhóm mới (ví dụ: NFT WL)" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></td>
            <td>
              <select value={adding.kind} onChange={(e) => setAdding({ ...adding, kind: e.target.value })}>
                {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </td>
            <td /><td />
            <td className="act">
              <button className="primary" onClick={() => run(async () => { await api.saveCategory(adding); setAdding({ ...adding, name: "" }); notify("Đã thêm nhóm"); reload(); })}>Thêm</button>
            </td>
          </tr>
        </tbody>
      </table>

      {del && (
        <Modal title={`Xóa nhóm “${del.name}”`} onClose={() => setDel(null)}>
          <p>Nhóm này có {del.rule_count} quy tắc. Chọn nơi chuyển các quy tắc và những lần sửa tay sang:</p>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            {cats.filter((c) => c.id !== del.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="">Không chuyển: xóa luôn các quy tắc đó</option>
          </select>
          <div className="actions">
            <button className="primary" onClick={() => run(async () => { await api.deleteCategory(del.id, target || null); setDel(null); notify("Đã xóa nhóm"); reload(); })}>Xóa nhóm</button>
            <button onClick={() => setDel(null)}>Hủy</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

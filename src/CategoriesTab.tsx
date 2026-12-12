import { useState } from "react";
import { api, errText, KIND_LABEL, type Category } from "./api";
import { Modal } from "./widgets";

export default function CategoriesTab({ cats, reload, notify }: { cats: Category[]; reload: () => void; notify: (m: string) => void }) {
  const [edits, setEdits] = useState<Record<string, Partial<Category>>>({});
  const [adding, setAdding] = useState({ name: "", color: "#4f8cff", kind: "neutral" });
  const [del, setDel] = useState<Category | null>(null);
  const [target, setTarget] = useState<string>("");

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };
  const val = <K extends keyof Category>(c: Category, k: K): Category[K] => (edits[c.id]?.[k] ?? c[k]) as Category[K];
  const set = (id: string, p: Partial<Category>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...p } }));

  return (
    <div>
      <p className="hint">Loại nhóm dùng để tính chỉ số Focus Time và Distraction ở bước sau: <b>Có giá trị</b> (làm việc, học), <b>Trung tính</b>, <b>Xao nhãng</b>.</p>
      <table className="rules">
        <thead><tr><th>Màu</th><th>Tên nhóm</th><th>Loại</th><th className="n">Số quy tắc</th><th /></tr></thead>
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
              <td className="act">
                {edits[c.id] && (
                  <button className="link" onClick={() => run(async () => {
                    await api.saveCategory({ id: c.id, name: val(c, "name"), color: val(c, "color"), kind: val(c, "kind") });
                    setEdits((e) => { const n = { ...e }; delete n[c.id]; return n; });
                    notify("Đã lưu nhóm");
                    reload();
                  })}>Lưu</button>
                )}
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
            <td />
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

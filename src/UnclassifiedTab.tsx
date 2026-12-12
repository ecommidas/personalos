import { useCallback, useEffect, useState } from "react";
import { api, errText, type Category, type Unclassified } from "./api";
import { fmtDuration } from "./format";

const keyOf = (it: Unclassified) => `${it.kind}:${it.key}`;

export default function UnclassifiedTab({ cats, onChanged, notify }: { cats: Category[]; onChanged: () => void; notify: (m: string) => void }) {
  const [items, setItems] = useState<Unclassified[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkCat, setBulkCat] = useState("");
  const [pick, setPick] = useState<Record<string, string>>({});
  const load = useCallback(async () => setItems(await api.unclassified(7)), []);
  useEffect(() => { load(); }, [load]);

  const toggle = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allOn = items.length > 0 && items.every((i) => sel.has(keyOf(i)));

  // Gán nhiều mục một lần: tạo 1 quy tắc cho các website, 1 quy tắc cho các ứng dụng.
  const assign = async (list: Unclassified[], cat: string) => {
    if (!cat) return notify("Chọn nhóm trước");
    if (list.length === 0) return notify("Chưa chọn mục nào");
    try {
      for (const kind of ["domain", "app"] as const) {
        const keys = list.filter((i) => i.kind === kind).map((i) => i.key);
        if (keys.length === 0) continue;
        await api.saveRule({
          priority: 50, field: kind, mtype: "equals", pattern: keys.join("\n"), category_id: cat,
          name: keys.length === 1 ? undefined : `${kind === "domain" ? "website" : "ứng dụng"}: ${keys.length} giá trị`,
        });
      }
      notify(`Đã gán ${list.length} mục vào một nhóm`);
      setSel(new Set());
      await load();
      onChanged();
    } catch (e) {
      notify(errText(e));
    }
  };

  if (items.length === 0) return <p className="empty">Không còn mục nào chưa phân loại trong 7 ngày qua.</p>;
  const chosen = items.filter((i) => sel.has(keyOf(i)));
  return (
    <div>
      <p className="hint">Các website và ứng dụng chưa khớp quy tắc nào trong 7 ngày qua, xếp theo thời gian dùng. Tích chọn nhiều mục rồi gán một lần: mỗi lần gán chỉ tạo một quy tắc.</p>
      <div className="bulkbar" role="group" aria-label="Gán hàng loạt">
        <label className="toggle"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(items.map(keyOf)))} /> Chọn tất cả</label>
        <span>{chosen.length > 0 ? `Đã chọn ${chosen.length} mục` : "Chưa chọn mục nào"}</span>
        <select value={bulkCat} onChange={(e) => setBulkCat(e.target.value)} aria-label="Nhóm cho các mục đã chọn">
          <option value="">Chọn nhóm…</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button className="primary" disabled={chosen.length === 0} onClick={() => assign(chosen, bulkCat)}>Gán {chosen.length || ""} mục đã chọn</button>
      </div>
      <table className="rules">
        <thead><tr><th className="chk" /><th>Mục</th><th>Ví dụ</th><th className="n">Thời gian</th><th className="n">Lần</th><th>Nhóm riêng</th><th /></tr></thead>
        <tbody>
          {items.map((it) => {
            const k = keyOf(it);
            return (
              <tr key={k} className={sel.has(k) ? "picked" : ""}>
                <td className="chk"><input type="checkbox" checked={sel.has(k)} aria-label={`Chọn ${it.key}`} onChange={() => toggle(k)} /></td>
                <td className="ellipsis"><b>{it.key}</b> <span className="tag">{it.kind === "domain" ? "website" : "ứng dụng"}</span></td>
                <td className="ellipsis" title={it.sample_url ?? it.sample_title}>{it.sample_title || it.sample_url || "—"}</td>
                <td className="n">{fmtDuration(it.ms)}</td>
                <td className="n">{it.count}</td>
                <td>
                  <select value={pick[k] ?? ""} onChange={(e) => setPick({ ...pick, [k]: e.target.value })}>
                    <option value="">Chọn nhóm…</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </td>
                <td className="act"><button className="link" onClick={() => assign([it], pick[k] ?? "")}>Gán</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { api, errText, type Category, type Unclassified } from "./api";
import { fmtDuration } from "./format";

export default function UnclassifiedTab({ cats, onChanged, notify }: { cats: Category[]; onChanged: () => void; notify: (m: string) => void }) {
  const [items, setItems] = useState<Unclassified[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const load = useCallback(async () => setItems(await api.unclassified(7)), []);
  useEffect(() => { load(); }, [load]);

  const assign = async (it: Unclassified) => {
    const cat = pick[`${it.kind}:${it.key}`];
    if (!cat) return notify("Chọn nhóm trước");
    try {
      await api.saveRule({ priority: 50, field: it.kind === "domain" ? "domain" : "app", mtype: "equals", pattern: it.key, category_id: cat });
      notify(`Đã tạo quy tắc cho ${it.key}`);
      await load();
      onChanged();
    } catch (e) {
      notify(errText(e));
    }
  };

  if (items.length === 0) return <p className="empty">Không còn mục nào chưa phân loại trong 7 ngày qua.</p>;
  return (
    <div>
      <p className="hint">Các website và ứng dụng chưa khớp quy tắc nào trong 7 ngày qua, xếp theo thời gian dùng. Chọn nhóm để tạo quy tắc “cả website” hoặc “cả ứng dụng” ngay.</p>
      <table className="rules">
        <thead><tr><th>Mục</th><th>Ví dụ</th><th className="n">Thời gian</th><th className="n">Lần</th><th>Nhóm</th><th /></tr></thead>
        <tbody>
          {items.map((it) => {
            const k = `${it.kind}:${it.key}`;
            return (
              <tr key={k}>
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
                <td className="act"><button className="link" onClick={() => assign(it)}>Gán</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

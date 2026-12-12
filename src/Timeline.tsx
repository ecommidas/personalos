import { useEffect, useState } from "react";
import { api, errText, type Block, type Category, type Day, type Scope } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { CatChip, Modal } from "./widgets";

const SHORT_MS = 3000;

function EditDialog({ block, onClose, onDone, notify }: { block: Block; onClose: () => void; onDone: () => void; notify: (m: string) => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [cat, setCat] = useState<string>(block.category_id ?? "");
  const hasUrl = !!block.url;
  const [scope, setScope] = useState<Scope>(hasUrl ? "url" : "app_title");
  useEffect(() => { api.categories().then(setCats); }, []);

  const scopes: { id: Scope; label: string; show: boolean }[] = [
    { id: "row", label: "Chỉ lần ghi nhận này", show: true },
    { id: "url", label: `Mọi lần truy cập URL ${block.url}`, show: hasUrl },
    { id: "domain", label: `Cả website ${block.domain}`, show: !!block.domain },
    { id: "app_title", label: `Ứng dụng ${block.app_name} có tiêu đề chứa “${block.title.replace(/^\(\d+\)\s*/, "")}”`, show: !hasUrl && !!block.title },
    { id: "app", label: `Mọi hoạt động của ứng dụng ${block.app_name}`, show: !hasUrl },
  ];

  const submit = async () => {
    if (!cat) return notify("Chọn nhóm trước");
    try {
      const msg = await api.feedback({ ids: block.ids, app: block.app_name, title: block.title, url: block.url, category_id: cat, scope, old_category_id: block.category_id });
      notify(msg);
      onDone();
    } catch (e) {
      notify(errText(e));
    }
  };

  return (
    <Modal title="Đổi nhóm" onClose={onClose}>
      <p className="dlg-info"><b>{block.app_name}</b> · {block.url ?? block.title}</p>
      <div className="chips">
        {cats.map((c) => (
          <button key={c.id} className={cat === c.id ? "chipbtn on" : "chipbtn"} onClick={() => setCat(c.id)}>
            <i style={{ background: c.color }} />{c.name}
          </button>
        ))}
      </div>
      <fieldset className="scopes">
        <legend>Áp dụng cho</legend>
        {scopes.filter((s) => s.show).map((s) => (
          <label key={s.id}><input type="radio" name="scope" checked={scope === s.id} onChange={() => setScope(s.id)} /> {s.label}</label>
        ))}
      </fieldset>
      <p className="hint">Chọn phạm vi rộng hơn “chỉ lần này” sẽ tạo quy tắc dùng lại được; toàn bộ lịch sử tự phân loại lại.</p>
      <div className="actions">
        <button className="primary" onClick={submit}>Áp dụng</button>
        <button onClick={onClose}>Hủy</button>
      </div>
    </Modal>
  );
}

export default function Timeline({ day, onChanged, notify }: { day: Day | null; onChanged: () => void; notify: (m: string) => void }) {
  const [hideShort, setHideShort] = useState(false);
  const [editing, setEditing] = useState<Block | null>(null);
  const all = day ? [...day.blocks].reverse() : [];
  const blocks = hideShort ? all.filter((b) => b.active_ms >= SHORT_MS) : all;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Dòng thời gian</h2>
        <label className="toggle">
          <input type="checkbox" checked={hideShort} onChange={(e) => setHideShort(e.target.checked)} />
          Ẩn đoạn dưới 3 giây
        </label>
      </div>
      <p className="hint">
        Mỗi URL là một lần ghi nhận riêng. Bấm vào một dòng để đổi nhóm và tạo quy tắc.
        {hideShort && ` Đang ẩn ${all.length - blocks.length} đoạn ngắn (vẫn được tính vào tổng thời gian).`}
      </p>
      {blocks.length === 0 ? (
        <p className="empty">Chưa có hoạt động nào trong ngày này.</p>
      ) : (
        <table className="tl">
          <thead>
            <tr><th className="tw">Thời gian</th><th>Ứng dụng</th><th>URL</th><th>Tiêu đề cửa sổ</th><th>Nhóm</th><th className="r">Thời lượng</th></tr>
          </thead>
          <tbody>
            {blocks.map((b) => (
              <tr key={b.start_ms} className="clickable" tabIndex={0} onClick={() => setEditing(b)} onKeyDown={(e) => e.key === "Enter" && setEditing(b)}>
                <td className="tw">{fmtTime(b.start_ms)} – {fmtTime(b.end_ms)}</td>
                <td>{b.app_name}</td>
                <td className="ellipsis" title={b.url ?? ""}>{b.url ?? "—"}</td>
                <td className="ellipsis" title={b.title}>{b.title || "—"}</td>
                <td><CatChip name={b.category_name} color={b.color} /></td>
                <td className="r">{fmtDuration(b.active_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <EditDialog block={editing} onClose={() => setEditing(null)} notify={notify} onDone={() => { setEditing(null); onChanged(); }} />
      )}
    </section>
  );
}

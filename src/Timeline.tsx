import { useEffect, useRef, useState } from "react";
import { api, errText, type Block, type Category, type Day, type Scope } from "./api";
import { fmtDuration, fmtTime } from "./format";
import { CatChip, Modal } from "./widgets";

const SHORT_MS = 3000;

function EditDialog({ blocks, onClose, onDone, notify }: { blocks: Block[]; onClose: () => void; onDone: () => void; notify: (m: string) => void }) {
  const multi = blocks.length > 1;
  const one = blocks[0];
  const [cats, setCats] = useState<Category[]>([]);
  const [cat, setCat] = useState<string>(multi ? "" : one.category_id ?? "");
  const withUrl = blocks.filter((b) => b.url).length;
  const withDomain = blocks.filter((b) => b.domain).length;
  const noUrl = blocks.length - withUrl;
  const [scope, setScope] = useState<Scope>(withUrl > 0 ? (multi ? "domain" : "url") : multi ? "app" : "app_title");
  useEffect(() => { api.categories().then(setCats); }, []);

  const scopes: { id: Scope; label: string; show: boolean }[] = multi
    ? [
        { id: "row", label: `Chỉ ${blocks.length} lần ghi nhận đã chọn`, show: true },
        { id: "url", label: `Các URL đã chọn (${withUrl} dòng có URL)`, show: withUrl > 0 },
        { id: "domain", label: `Cả các website của những dòng đã chọn (${withDomain} dòng có tên miền)`, show: withDomain > 0 },
        { id: "app", label: `Cả các ứng dụng của những dòng không có URL (${noUrl} dòng)`, show: noUrl > 0 },
      ]
    : [
        { id: "row", label: "Chỉ lần ghi nhận này", show: true },
        { id: "url", label: `Mọi lần truy cập URL ${one.url}`, show: !!one.url },
        { id: "domain", label: `Cả website ${one.domain}`, show: !!one.domain },
        { id: "app_title", label: `Ứng dụng ${one.app_name} có tiêu đề chứa “${one.title.replace(/^\(\d+\)\s*/, "")}”`, show: !one.url && !!one.title },
        { id: "app", label: `Mọi hoạt động của ứng dụng ${one.app_name}`, show: !one.url },
      ];

  const submit = async () => {
    if (!cat) return notify("Chọn nhóm trước");
    try {
      const msg = multi
        ? await api.feedbackMulti({
            items: blocks.map((b) => ({ ids: b.ids, app: b.app_name, url: b.url, old_category_id: b.category_id })),
            category_id: cat,
            scope: scope as "row" | "url" | "domain" | "app",
          })
        : await api.feedback({ ids: one.ids, app: one.app_name, title: one.title, url: one.url, category_id: cat, scope, old_category_id: one.category_id });
      notify(msg);
      onDone();
    } catch (e) {
      notify(errText(e));
    }
  };

  return (
    <Modal title={multi ? `Đổi nhóm cho ${blocks.length} dòng` : "Đổi nhóm"} onClose={onClose}>
      <p className="dlg-info">
        {multi ? blocks.slice(0, 4).map((b) => b.domain ?? b.app_name).join(", ") + (blocks.length > 4 ? ", …" : "") : <><b>{one.app_name}</b> · {one.url ?? one.title}</>}
      </p>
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
      <p className="hint">Chọn phạm vi rộng hơn “chỉ lần ghi nhận” sẽ tạo <b>một</b> quy tắc dùng lại được; toàn bộ lịch sử tự phân loại lại.</p>
      <div className="actions">
        <button className="primary" onClick={submit}>Áp dụng</button>
        <button onClick={onClose}>Hủy</button>
      </div>
    </Modal>
  );
}

export default function Timeline({ day, onChanged, notify }: { day: Day | null; onChanged: () => void; notify: (m: string) => void }) {
  const [hideShort, setHideShort] = useState(false);
  const [editing, setEditing] = useState<Block[] | null>(null);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const last = useRef<number | null>(null);
  const all = day ? [...day.blocks].reverse() : [];
  const blocks = hideShort ? all.filter((b) => b.active_ms >= SHORT_MS) : all;
  const chosen = blocks.filter((b) => sel.has(b.start_ms));
  const allOn = blocks.length > 0 && chosen.length === blocks.length;

  // Tích chọn; giữ Shift để chọn cả khoảng từ dòng vừa chọn trước đó.
  const toggle = (i: number, shift: boolean) => {
    setSel((s) => {
      const n = new Set(s);
      if (shift && last.current !== null) {
        const [x, y] = [Math.min(last.current, i), Math.max(last.current, i)];
        const on = !n.has(blocks[i].start_ms);
        for (let k = x; k <= y; k++) on ? n.add(blocks[k].start_ms) : n.delete(blocks[k].start_ms);
      } else {
        n.has(blocks[i].start_ms) ? n.delete(blocks[i].start_ms) : n.add(blocks[i].start_ms);
      }
      return n;
    });
    last.current = i;
  };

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
        Mỗi URL là một lần ghi nhận riêng. Bấm vào một dòng để đổi nhóm; tích chọn nhiều dòng (giữ Shift để chọn cả khoảng) rồi đổi nhóm một lần.
        {hideShort && ` Đang ẩn ${all.length - blocks.length} đoạn ngắn (vẫn được tính vào tổng thời gian).`}
      </p>
      {chosen.length > 0 && (
        <div className="bulkbar" role="group" aria-label="Thao tác hàng loạt">
          <span><b>{chosen.length}</b> dòng đã chọn</span>
          <button className="primary" onClick={() => setEditing(chosen)}>Đổi nhóm…</button>
          <button onClick={() => setSel(new Set())}>Bỏ chọn</button>
        </div>
      )}
      {blocks.length === 0 ? (
        <p className="empty">Chưa có hoạt động nào trong ngày này.</p>
      ) : (
        <table className="tl">
          <thead>
            <tr>
              <th className="chk"><input type="checkbox" aria-label="Chọn tất cả" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(blocks.map((b) => b.start_ms)))} /></th>
              <th className="tw">Thời gian</th><th>Ứng dụng</th><th>URL</th><th>Tiêu đề cửa sổ</th><th>Nhóm</th><th className="r">Thời lượng</th>
            </tr>
          </thead>
          <tbody>
            {blocks.map((b, i) => (
              <tr key={b.start_ms} className={`clickable${sel.has(b.start_ms) ? " picked" : ""}`} tabIndex={0} onClick={() => setEditing([b])} onKeyDown={(e) => e.key === "Enter" && setEditing([b])}>
                <td className="chk" onClick={(e) => e.stopPropagation()}>
                  <input type="checkbox" aria-label="Chọn dòng" checked={sel.has(b.start_ms)} onChange={() => undefined} onClick={(e) => toggle(i, e.shiftKey)} />
                </td>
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
        <EditDialog blocks={editing} onClose={() => setEditing(null)} notify={notify} onDone={() => { setEditing(null); setSel(new Set()); onChanged(); }} />
      )}
    </section>
  );
}

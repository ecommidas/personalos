import { useCallback, useEffect, useState } from "react";
import { api, errText, type AiPreview, type Unclassified } from "./api";
import { Modal } from "./widgets";
import { fmtDuration } from "./format";

const keyOf = (it: Unclassified) => `${it.kind}:${it.key}`;

export default function UnclassifiedTab({ projects, topics, onChanged, notify }: { projects: string[]; topics: Record<string,string>; onChanged: () => void; notify: (m: string) => void }) {
  const [items, setItems] = useState<Unclassified[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkProject, setBulkProject] = useState("");
  const [pick, setPick] = useState<Record<string, string>>({});
  const [prev, setPrev] = useState<AiPreview | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(async () => setItems(await api.unclassified(7)), []);
  useEffect(() => { load(); }, [load]);

  const toggle = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allOn = items.length > 0 && items.every((i) => sel.has(keyOf(i)));

  // Gán nhiều mục một lần: tạo 1 quy tắc cho các website, 1 quy tắc cho các ứng dụng.
  const assign = async (list: Unclassified[], project: string) => {
    const cat=topics[project];
    if (!project || !cat) return notify("Chọn Project trước");
    if (list.length === 0) return notify("Chưa chọn mục nào");
    try {
      for (const kind of ["domain", "app"] as const) {
        const keys = list.filter((i) => i.kind === kind).map((i) => i.key);
        if (keys.length === 0) continue;
        await api.saveRule({
          priority: 50, field: kind, mtype: "equals", pattern: keys.join("\n"), category_id: cat, project_name: project,
          name: keys.length === 1 ? undefined : `${kind === "domain" ? "website" : "ứng dụng"}: ${keys.length} giá trị`,
        });
      }
      notify(`Đã gán ${list.length} mục vào Project “${project}”`);
      setSel(new Set());
      await load();
      onChanged();
    } catch (e) {
      notify(errText(e));
    }
  };

  const openPreview = async () => {
    try { setPrev(await api.aiPreview(7)); } catch (e) { notify(errText(e)); }
  };
  const ask = async () => {
    setAsking(true);
    try {
      const r = await api.aiClassify(7);
      notify(r.message);
      setPrev(null);
      await load();
    } catch (e) {
      notify(errText(e));
    } finally {
      setAsking(false);
    }
  };
  const acceptAi = async (list: Unclassified[]) => {
    const picks = list.filter((i) => i.suggestion).map((i) => ({ key: keyOf(i), category_id: i.suggestion!.category_id,
      project_name: projects.find((project) => topics[project] === i.suggestion!.category_id) ?? null }));
    if (picks.length === 0) return notify("Không có gợi ý AI nào trong các mục đã chọn");
    try {
      notify(await api.aiAccept(picks));
      setSel(new Set());
      await load();
      onChanged();
    } catch (e) {
      notify(errText(e));
    }
  };
  const rejectAi = async (list: Unclassified[]) => {
    const keys = list.filter((i) => i.suggestion).map(keyOf);
    if (keys.length === 0) return notify("Không có gợi ý AI nào trong các mục đã chọn");
    try {
      notify(await api.aiReject(keys));
      await load();
    } catch (e) {
      notify(errText(e));
    }
  };

  const aiBar = (
    <div className="bulkbar aibar">
      <span>Gợi ý bằng AI cho các mục chưa khớp quy tắc:</span>
      <button onClick={openPreview}>Xem trước &amp; hỏi AI…</button>
      {items.some((i) => i.suggestion) && (
        <button className="primary" onClick={() => acceptAi(items)}>Chấp nhận tất cả gợi ý ({items.filter((i) => i.suggestion).length})</button>
      )}
    </div>
  );

  const previewModal = prev && (
    <Modal title="Gửi tới AI: xem trước" onClose={() => !asking && setPrev(null)}>
      {!prev.enabled && <p className="warn">AI đang tắt. Bật trong Cài đặt → AI phân loại.</p>}
      {prev.enabled && !prev.configured && <p className="warn">Chưa nhập địa chỉ API và tên model trong Cài đặt.</p>}
      <p>
        <b>{prev.items.length}</b> mục mới (dùng từ 10 giây trở lên, chưa từng hỏi) · cần <b>{prev.requests_needed}</b> yêu cầu · hôm nay đã dùng {prev.used_today}/{prev.daily_limit}
        {prev.endpoint && <> · tới <code>{prev.endpoint}</code> ({prev.model})</>}
      </p>
      {prev.items.length === 0 ? (
        <p className="empty">Không có mục nào cần hỏi.</p>
      ) : (
        <div className="prevtable">
          <table>
            <thead><tr><th>Khóa</th><th>Tiêu đề đã ẩn danh (tối đa 3)</th></tr></thead>
            <tbody>
              {prev.items.map((i) => (
                <tr key={i.key}><td className="ellipsis"><b>{i.key}</b></td><td className="ellipsis" title={i.titles.join(" | ")}>{i.titles.join(" | ") || "—"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details>
        <summary>Xem nguyên văn nội dung gửi đi (yêu cầu đầu tiên)</summary>
        <pre className="raw">{prev.system}{"\n\n--- user ---\n"}{prev.user}</pre>
      </details>
      <div className="actions">
        <button className="primary" disabled={asking || !prev.enabled || !prev.configured || prev.items.length === 0} onClick={ask}>
          {asking ? "Đang hỏi AI…" : "Gửi tới AI"}
        </button>
        <button disabled={asking} onClick={() => setPrev(null)}>Hủy</button>
      </div>
    </Modal>
  );

  if (items.length === 0) return <div>{aiBar}<p className="empty">Không còn mục nào chưa phân loại trong 7 ngày qua.</p>{previewModal}</div>;
  const chosen = items.filter((i) => sel.has(keyOf(i)));
  return (
    <div>
      <p className="hint">Các website và ứng dụng chưa khớp quy tắc nào trong 7 ngày qua, xếp theo thời gian dùng. Tích chọn nhiều mục rồi gán một lần: mỗi lần gán chỉ tạo một quy tắc.</p>
      {aiBar}
      <div className="bulkbar" role="group" aria-label="Gán hàng loạt">
        <label className="toggle"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(items.map(keyOf)))} /> Chọn tất cả</label>
        <span>{chosen.length > 0 ? `Đã chọn ${chosen.length} mục` : "Chưa chọn mục nào"}</span>
        <select value={bulkProject} onChange={(e) => setBulkProject(e.target.value)} aria-label="Project cho các mục đã chọn">
          <option value="">Chọn Project…</option>
          {projects.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <button className="primary" disabled={chosen.length === 0 || !bulkProject} onClick={() => assign(chosen, bulkProject)}>Gán {chosen.length || ""} mục đã chọn</button>
        <button disabled={!chosen.some((i) => i.suggestion)} onClick={() => acceptAi(chosen)}>Chấp nhận gợi ý AI</button>
        <button className="link" disabled={!chosen.some((i) => i.suggestion)} onClick={() => rejectAi(chosen)}>Bỏ qua gợi ý</button>
      </div>
      <table className="rules">
        <thead><tr><th className="chk" /><th>Mục</th><th>Ví dụ</th><th className="n">Thời gian</th><th className="n">Lần</th><th>Gợi ý AI</th><th>Project</th><th /></tr></thead>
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
                <td className="sugg">
                  {it.suggestion ? (
                    <>
                      <span className="catchip"><i style={{ background: it.suggestion.color }} />{projects.find((project) => topics[project] === it.suggestion!.category_id) ?? it.suggestion.category_name}</span>
                      <small>{Math.round(it.suggestion.confidence * 100)}%</small>
                      <button className="link" onClick={() => acceptAi([it])}>Nhận</button>
                      <button className="link danger" onClick={() => rejectAi([it])}>Bỏ</button>
                    </>
                  ) : "—"}
                </td>
                <td>
                  <select value={pick[k] ?? ""} onChange={(e) => setPick({ ...pick, [k]: e.target.value })}>
                    <option value="">Chọn Project…</option>
                    {projects.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </td>
                <td className="act"><button className="link" onClick={() => assign([it], pick[k] ?? "")}>Gán</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {previewModal}
    </div>
  );
}

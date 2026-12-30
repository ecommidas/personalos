import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, FIELD_LABEL, TYPE_LABEL, type BulkInput, type Category, type Rule, type RuleInput, type TestResult } from "./api";
import { fmtDuration } from "./format";
import { cmpName, usePersisted } from "./sorting";

const empty = (cat: string): RuleInput => ({ priority: 50, field: "domain", mtype: "equals", pattern: "", category_id: cat, enabled: true });

const vals = (p: string | null) => (p ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
const quoted = (p: string | null) => vals(p).map((x) => `“${x}”`).join(" hoặc ");

function condText(r: Rule) {
  const c1 = `${FIELD_LABEL[r.field] ?? r.field} ${TYPE_LABEL[r.mtype] ?? r.mtype} ${quoted(r.pattern)}`;
  return r.field2 ? `${c1} VÀ ${FIELD_LABEL[r.field2] ?? r.field2} ${TYPE_LABEL[r.mtype2 ?? ""] ?? r.mtype2} ${quoted(r.pattern2)}` : c1;
}

function Cond({ prefix, v, set }: { prefix: "" | "2"; v: RuleInput; set: (p: Partial<RuleInput>) => void }) {
  const f = (prefix ? v.field2 : v.field) ?? "title";
  const t = (prefix ? v.mtype2 : v.mtype) ?? "contains";
  const p = (prefix ? v.pattern2 : v.pattern) ?? "";
  const upd = (k: "field" | "mtype" | "pattern", val: string) => {
    // Dán danh sách ngăn cách bằng dấu phẩy/chấm phẩy: tự tách thành mỗi dòng một giá trị (trừ trường Tiêu đề).
    if (k === "pattern" && f !== "title" && t !== "regex") val = val.replace(/[,;]\s*/g, "\n");
    set(prefix ? ({ [`${k}2`]: val } as Partial<RuleInput>) : ({ [k]: val } as Partial<RuleInput>));
  };
  return (
    <div className="cond">
      <select value={f} onChange={(e) => upd("field", e.target.value)}>
        {Object.entries(FIELD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <select value={t} onChange={(e) => upd("mtype", e.target.value)}>
        {Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <textarea
        value={p}
        rows={Math.min(8, Math.max(1, p.split("\n").length))}
        placeholder={(f === "url" ? "x.com/abcxyz" : f === "domain" ? "x.com" : f === "app" ? "chrome" : "từ khóa") + "\n(mỗi dòng một giá trị, khớp một trong các giá trị)"}
        onChange={(e) => upd("pattern", e.target.value)}
      />
    </div>
  );
}

export default function RulesTab({ cats, projects, topics, onChanged, notify }: { cats: Category[]; projects: string[]; topics: Record<string,string>; onChanged: () => void; notify: (m: string) => void }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [draft, setDraft] = useState<RuleInput | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [q, setQ] = useState("");
  const [io, setIo] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkCat, setBulkCat] = useState("");
  const [bulkPrio, setBulkPrio] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [sort, setSort] = usePersisted<"priority" | "name">("pos.sort.rules", "priority", ["priority", "name"]);
  const last = useRef<number | null>(null);

  const load = useCallback(async () => setRules(await api.rules()), []);
  useEffect(() => { load(); }, [load]);

  const changed = async () => { await load(); onChanged(); };
  const patch = (p: Partial<RuleInput>) => { setDraft((d) => (d ? { ...d, ...p } : d)); setTest(null); };
  const second = !!draft?.field2;

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };

  const shown = rules.filter(
    (r) => (!catFilter || r.project_name === catFilter) && (!q || `${condText(r)} ${r.project_name ?? ""} ${r.name}`.toLowerCase().includes(q.toLowerCase())),
  );
  if (sort === "name") shown.sort((a, b) => cmpName(a.project_name ?? "", b.project_name ?? "") || a.priority - b.priority);
  const chosen = shown.filter((r) => sel.has(r.id));
  const allOn = shown.length > 0 && chosen.length === shown.length;

  // Tích chọn; giữ Shift để chọn cả khoảng từ dòng vừa chọn trước đó.
  const toggle = (i: number, shift: boolean) => {
    setSel((s) => {
      const n = new Set(s);
      if (shift && last.current !== null) {
        const [x, y] = [Math.min(last.current, i), Math.max(last.current, i)];
        const on = !n.has(shown[i].id);
        for (let k = x; k <= y; k++) on ? n.add(shown[k].id) : n.delete(shown[k].id);
      } else {
        n.has(shown[i].id) ? n.delete(shown[i].id) : n.add(shown[i].id);
      }
      return n;
    });
    last.current = i;
  };

  const bulk = (b: Omit<BulkInput, "ids">, okMsg?: string) =>
    run(async () => {
      const msg = await api.bulkRules({ ids: chosen.map((r) => r.id), ...b });
      notify(okMsg ?? msg);
      if (b.delete) setSel(new Set());
      setConfirmDel(false);
      await changed();
    });

  return (
    <div>
      <div className="toolbar">
        <input className="search" placeholder="Tìm quy tắc…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="inl">Sắp xếp theo
          <select value={sort} onChange={(e) => setSort(e.target.value as "priority" | "name")} aria-label="Sắp xếp quy tắc">
            <option value="priority">Ưu tiên (thứ tự xét)</option>
            <option value="name">Project</option>
          </select>
        </label>
        <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Lọc theo Project">
          <option value="">Mọi Project</option>
          {projects.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
          <button className="primary" onClick={() => { setDraft({ ...empty(cats[0]?.id ?? ""), project_name: projects[0] ?? null }); setTest(null); }}>+ Thêm quy tắc</button>
        <button onClick={() => run(async () => { await navigator.clipboard.writeText(await api.exportRules()); notify("Đã sao chép JSON quy tắc vào clipboard"); })}>Xuất (sao chép)</button>
        <button onClick={() => setIo("")}>Nhập JSON</button>
      </div>

      {io !== null && (
        <div className="form">
          <label>Dán JSON đã xuất:</label>
          <textarea rows={5} value={io} onChange={(e) => setIo(e.target.value)} />
          <div className="actions">
            <button className="primary" onClick={() => run(async () => { notify(await api.importRules(io)); setIo(null); await changed(); })}>Nhập</button>
            <button onClick={() => setIo(null)}>Hủy</button>
          </div>
        </div>
      )}

      {draft && (
        <div className="form">
          <h3>{draft.id ? "Sửa quy tắc" : "Quy tắc mới"}</h3>
          <Cond prefix="" v={draft} set={patch} />
          {second ? (
            <div className="and"><span>VÀ</span><Cond prefix="2" v={draft} set={patch} />
              <button className="link" onClick={() => patch({ field2: null, mtype2: null, pattern2: null })}>Bỏ điều kiện này</button></div>
          ) : (
            <button className="link" onClick={() => patch({ field2: "title", mtype2: "contains", pattern2: "" })}>+ Thêm điều kiện VÀ</button>
          )}
          <div className="row-inline">
            <label>Project
              <select value={draft.project_name ?? ""} onChange={(e) => { const project_name=e.target.value || null; patch({ project_name, category_id: (project_name && topics[project_name]) || draft.category_id || cats[0]?.id || "" }); }}>
                <option value="">Chưa gán Project</option>
                {projects.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label title="Quy tắc đầu tiên khớp sẽ thắng. Cùng số thì quy tắc tạo hoặc sửa gần nhất thắng. Mặc định 50; dùng số nhỏ hơn (1-44) để một ngoại lệ thắng các quy tắc có sẵn.">Ưu tiên (số nhỏ xét trước)
              <input type="number" value={draft.priority} onChange={(e) => patch({ priority: Number(e.target.value) })} />
            </label>
            <label>Tên (tùy chọn)
              <input value={draft.name ?? ""} onChange={(e) => patch({ name: e.target.value })} />
            </label>
          </div>
          <p className="hint">Mỗi dòng là một giá trị, chỉ cần khớp một trong số đó (dán một danh sách tên miền là xong). Tên miền “bằng” khớp cả tên miền con. Với URL, dán nguyên địa chỉ cũng được (tự bỏ https://, www. và dấu / cuối); “bắt đầu bằng” khớp cả các trang con.</p>
          {test && (
            <div className="testres">
              Khớp <b>{test.matches}</b> lần ghi nhận trong 30 ngày qua, tổng <b>{fmtDuration(test.total_ms)}</b>.
              {test.samples.map((s, i) => <div key={i} className="sample">{s.app} · {s.url ?? s.title}</div>)}
            </div>
          )}
          <div className="actions">
            <button onClick={() => run(async () => setTest(await api.testRule(draft, 30)))}>Thử (30 ngày)</button>
            <button className="primary" onClick={() => run(async () => { await api.saveRule(draft); setDraft(null); notify("Đã lưu quy tắc, lịch sử đã được phân loại lại"); await changed(); })}>Lưu</button>
            <button onClick={() => setDraft(null)}>Hủy</button>
          </div>
        </div>
      )}

      {chosen.length > 0 && (
        <div className="bulkbar" role="group" aria-label="Sửa hàng loạt">
          <span><b>{chosen.length}</b> quy tắc đã chọn</span>
          <select value={bulkCat} onChange={(e) => setBulkCat(e.target.value)} aria-label="Project mới">
            <option value="">Chọn Project…</option>
            {projects.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <button disabled={!bulkCat || !topics[bulkCat]} onClick={() => bulk({ category_id: topics[bulkCat], project_name: bulkCat })}>Đổi Project</button>
          <input type="number" className="prio" placeholder="Ưu tiên" value={bulkPrio} onChange={(e) => setBulkPrio(e.target.value)} aria-label="Ưu tiên mới" />
          <button disabled={bulkPrio === ""} onClick={() => bulk({ priority: Number(bulkPrio) })}>Đổi ưu tiên</button>
          <button onClick={() => bulk({ enabled: true })}>Bật</button>
          <button onClick={() => bulk({ enabled: false })}>Tắt</button>
          <button title="Gộp các quy tắc cùng trường và kiểu khớp thành một quy tắc nhiều giá trị (dùng nhóm đã chọn ở ô bên trái nếu có)"
            disabled={chosen.length < 2}
            onClick={() => run(async () => { notify(await api.mergeRules(chosen.map((r) => r.id), bulkCat || null)); setSel(new Set()); await changed(); })}>
            Gộp thành 1
          </button>
          {confirmDel
            ? <button className="danger-solid" onClick={() => bulk({ delete: true })}>Bấm lần nữa để xóa {chosen.length} quy tắc</button>
            : <button className="danger-outline" onClick={() => setConfirmDel(true)}>Xóa</button>}
          <button className="link" onClick={() => { setSel(new Set()); setConfirmDel(false); }}>Bỏ chọn</button>
        </div>
      )}

      <table className="rules">
        <thead><tr><th className="chk"><input type="checkbox" aria-label="Chọn tất cả quy tắc đang hiển thị" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(shown.map((r) => r.id)))} /></th><th className="n">Ưu tiên</th><th>Điều kiện</th><th>Project</th><th>Nguồn</th><th>Bật</th><th /></tr></thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={r.id} className={`${r.enabled ? "" : "off"}${sel.has(r.id) ? " picked" : ""}`}>
              <td className="chk"><input type="checkbox" aria-label={`Chọn quy tắc ${r.name}`} checked={sel.has(r.id)} onChange={() => undefined} onClick={(e) => toggle(i, e.shiftKey)} /></td>
              <td className="n">{r.priority}</td>
              <td className="ellipsis" title={condText(r)}>{condText(r)}</td>
              <td>{r.project_name || <span className="muted">Chưa gán Project</span>}</td>
              <td>{r.source === "feedback" ? "từ sửa tay" : "quy tắc"}</td>
              <td><input type="checkbox" checked={r.enabled} aria-label="Bật quy tắc" onChange={(e) => run(async () => { await api.setRuleEnabled(r.id, e.target.checked); await changed(); })} /></td>
              <td className="act">
                <button className="link" onClick={() => { setDraft({ id: r.id, name: r.name, priority: r.priority, field: r.field, mtype: r.mtype, pattern: r.pattern, field2: r.field2, mtype2: r.mtype2, pattern2: r.pattern2, category_id: r.category_id, project_name:r.project_name, enabled: r.enabled }); setTest(null); }}>Sửa</button>
                <button className="link danger" onClick={() => run(async () => { await api.deleteRule(r.id); await changed(); })}>Xóa</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length === 0 && <p className="empty">Không có quy tắc nào.</p>}
    </div>
  );
}

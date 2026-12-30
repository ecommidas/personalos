import { useState } from "react";
import { addDays } from "./fmt";
import { parseRule } from "./recur";
import { type Store, statusLabel, today } from "./store";
import { Icon, Progress } from "./ui";

const REMIND = ["08:00", "09:00", "12:00", "17:00", "20:00"];
const WEEKDAYS: [number, string][] = [[1, "T2"], [2, "T3"], [3, "T4"], [4, "T5"], [5, "T6"], [6, "T7"], [7, "CN"]];
const FREQS: [string, string][] = [["none", "Không lặp"], ["daily", "Hằng ngày"], ["weekly", "Hằng tuần"], ["monthly", "Hằng tháng"]];

/** Khung sửa việc (hiện từ dưới lên). `id = null` là tạo việc mới. */
export default function Editor({ store, id, defaults, onClose }: {
  store: Store; id: string | null; defaults: { planned_date: string; status: string; section?: string }; onClose: () => void;
}) {
  const t = id ? store.task(id) : undefined;
  const rule = parseRule(t?.recur);
  const init = {
    freq: (rule?.freq ?? "none") as string, interval: String(rule?.interval ?? 1), days: rule?.days ?? ([] as number[]), remind: t?.remind_time ?? "",
    title: t?.title ?? "", status: t?.status ?? defaults.status, section: t?.section ?? defaults.section ?? "",
    start: t?.start_date ?? "", due: t?.due_date ?? "", notes: t?.notes ?? "",
    workCategory:t?.work_category??"reactive",
  };
  const [f, setF] = useState(init);
  const set = <K extends keyof typeof init>(k: K, v: (typeof init)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [newItem, setNewItem] = useState("");
  const statuses = store.statuses();
  const items = id ? store.items(id) : [];
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const day = today();

  const close = () => { if (dirty && !confirmDiscard) setConfirmDiscard(true); else onClose(); };

  const save = () => {
    if (!f.title.trim()) return setErr("Cần nhập tên việc");
    if (f.start && f.due && f.start > f.due) return setErr("Ngày bắt đầu không được sau hạn hoàn thành");
    const anchor = f.due || f.start;
    if (f.freq !== "none" && !anchor) return setErr("Việc lặp lại cần có ngày lên lịch hoặc hạn hoàn thành");
    const recur = f.freq === "none" ? "" : JSON.stringify({
      freq: f.freq, interval: Math.min(365, Math.max(1, Math.round(Number(f.interval) || 1))),
      ...(f.freq === "weekly" && f.days.length > 0 ? { days: [...f.days].sort() } : {}),
      ...(f.freq === "monthly" ? { dom: Number(anchor.slice(8, 10)) } : {}),
    });
    const patch = {
      recur, remind_time: f.remind,
      title: f.title, status: f.status, category_id: t?.category_id ?? null, section: f.section.trim().slice(0, 60), planned_date: "",
      start_date: f.start, due_date: f.due, est_minutes: 30, notes: f.notes.trim() === "" ? null : f.notes,
      scheduling_type: ({proactive:"deep_work",preactive:"deep_work",reactive:"flexible",active:"micro"} as const)[f.workCategory as "proactive"|"reactive"|"active"|"preactive"], priority: "medium" as const, work_category:f.workCategory as "proactive"|"reactive"|"active"|"preactive",
      min_session_minutes: 25, max_session_minutes:180, max_sessions_per_day:0,
    };
    if (id) store.updateTask(id, patch); else store.createTask(patch);
    onClose();
  };

  if (id && !t) return null; // việc đã bị xóa ở nơi khác

  const quick = (k: "start" | "due") => (
    <div className="chips tight" aria-label="Chọn nhanh">
      {([["Hôm nay", 0], ["Ngày mai", 1], ["+7 ngày", 7]] as const).map(([l, n]) => (
        <button type="button" key={l} className={`chip sm${f[k] === addDays(day, n) ? " on" : ""}`} onClick={() => set(k, addDays(day, n))}>{l}</button>
      ))}
    </div>
  );
  const date = (label: string, k: "start" | "due") => (
    <div className="drow">
      <span className="dl">{label}</span>
      <span className="dt">
        <input type="date" value={f[k]} aria-label={label} onChange={(e) => set(k, e.target.value)} />
        {f[k] && <button type="button" className="x" aria-label={`Xóa ${label}`} onClick={() => set(k, "")}><Icon name="close" size={14} /></button>}
      </span>
    </div>
  );

  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label={id ? "Sửa việc" : "Việc mới"}>
      <div className="sheet">
        <header className="sheet-h">
          <button className="link" onClick={close}>Hủy</button>
          <b>{id ? "Chi tiết việc" : "Việc mới"}</b>
          <button className="primary sm" onClick={save}>Lưu</button>
        </header>
        <div className="sheet-b">
          {confirmDiscard && (
            <div className="banner" role="alert">
              <span>Bỏ các thay đổi chưa lưu?</span>
              <span><button className="del sm" onClick={onClose}>Bỏ</button> <button className="sm" onClick={() => setConfirmDiscard(false)}>Tiếp tục sửa</button></span>
            </div>
          )}
          <textarea className="etitle" rows={2} value={f.title} maxLength={200} placeholder="Tên việc" aria-label="Tên việc" autoFocus={!id} onChange={(e) => set("title", e.target.value)} />

          <div className="fgroup">
            <div className="flabel">Trạng thái</div>
            <div className="chips wrap" role="radiogroup" aria-label="Trạng thái">
              {(statuses.includes(f.status) ? statuses : [...statuses, f.status]).map((s) => (
                <button type="button" key={s} role="radio" aria-checked={f.status === s} className={`chip${f.status === s ? " on" : ""}`} onClick={() => set("status", s)}>{statusLabel(s)}</button>
              ))}
            </div>
          </div>

          <div className="fgroup">
            <div className="flabel">Project</div>
            <input value={f.section} maxLength={60} placeholder="Ngoài Project" aria-label="Project" list="web-project-options" onChange={(e) => set("section", e.target.value)} />
            <datalist id="web-project-options">{store.sections().map((s) => <option key={s} value={s} />)}</datalist>
            <small className="hint">Chọn Project để gắn công việc vào dự án đang triển khai; để trống nếu là việc cá nhân hoặc ngoài Project.</small>
          </div>

          <div className="fgroup">
            <div className="flabel">Ngày</div>
            <div className="dates">{date("Bắt đầu", "start")}{quick("start")}{date("Hoàn thành trước", "due")}{quick("due")}</div>
          </div>

          <div className="fgroup">
            <div className="flabel">Lặp lại</div>
            <div className="chips wrap" role="radiogroup" aria-label="Lặp lại">
              {FREQS.map(([v, l]) => <button type="button" key={v} role="radio" aria-checked={f.freq === v} className={`chip${f.freq === v ? " on" : ""}`} onClick={() => set("freq", v)}>{l}</button>)}
            </div>
            {f.freq !== "none" && (
              <>
                <label className="custom">mỗi <input type="number" inputMode="numeric" min={1} max={365} value={f.interval} aria-label="Chu kỳ lặp" onChange={(e) => set("interval", e.target.value)} />
                  {f.freq === "daily" ? "ngày" : f.freq === "weekly" ? "tuần" : "tháng"}</label>
                {f.freq === "weekly" && (
                  <div className="chips wrap" role="group" aria-label="Các thứ trong tuần">
                    {WEEKDAYS.map(([n, l]) => (
                      <button type="button" key={n} aria-pressed={f.days.includes(n)} className={`chip sm${f.days.includes(n) ? " on" : ""}`}
                        onClick={() => set("days", f.days.includes(n) ? f.days.filter((x) => x !== n) : [...f.days, n])}>{l}</button>
                    ))}
                  </div>
                )}
                <small className="hint">Khi bạn hoàn thành việc này, việc kế tiếp sẽ tự được tạo (kèm việc con).</small>
              </>
            )}
          </div>

          <div className="fgroup">
            <div className="flabel">Nhắc lúc</div>
            <div className="chips wrap" role="radiogroup" aria-label="Giờ nhắc">
              <button type="button" role="radio" aria-checked={f.remind === ""} className={`chip${f.remind === "" ? " on" : ""}`} onClick={() => set("remind", "")}>Không nhắc</button>
              {REMIND.map((r) => <button type="button" key={r} role="radio" aria-checked={f.remind === r} className={`chip${f.remind === r ? " on" : ""}`} onClick={() => set("remind", r)}>{r}</button>)}
              <label className="custom">giờ khác <input type="time" value={f.remind} aria-label="Giờ nhắc" onChange={(e) => set("remind", e.target.value)} /></label>
            </div>
            <small className="hint">Nhắc vào ngày hạn (hoặc ngày lên lịch) của việc. Cần bật thông báo trong menu ⋯.</small>
          </div>

          <div className="fgroup">
            <div className="flabel">Phân loại công việc</div>
            <div className="chips wrap">
              {([["proactive","Proactive · chủ động · cao/cao"],["reactive","Reactive · phản hồi · cao/thấp"],["active","Active · thực thi · thấp/thấp"],["preactive","Preactive · chuẩn bị · thấp/cao"]] as const).map(([v,l]) =>
                <button type="button" key={v} className={`chip work-${v}${f.workCategory===v?" on":""}`} onClick={()=>set("workCategory",v)}>{l}</button>)}
            </div>
            <small className="hint">Proactive: giải quyết vấn đề, quyết định quan trọng. Reactive: họp, hỗ trợ. Active: thủ tục, email. Preactive: lập kế hoạch, nhìn lại.</small>
          </div>

          <div className="fgroup">
            <div className="flabel">Ghi chú</div>
            <textarea rows={3} value={f.notes} placeholder="Thêm ghi chú…" aria-label="Ghi chú" onChange={(e) => set("notes", e.target.value)} />
          </div>

          <div className="fgroup">
            <div className="flabel">Việc con {items.length > 0 && <small>{items.filter((i) => i.done).length}/{items.length}</small>}</div>
            {id ? (
              <>
                {items.length > 0 && <Progress done={items.filter((i) => i.done).length} total={items.length} />}
                {items.map((i) => (
                  <div className="item" key={i.id}>
                    <input type="checkbox" checked={i.done} aria-label={i.title} onChange={() => store.toggleItem(i.id)} />
                    <span className={i.done ? "done" : ""}>{i.title}</span>
                    <button type="button" className="x" aria-label={`Xóa việc con ${i.title}`} onClick={() => store.deleteItem(i.id)}><Icon name="close" size={14} /></button>
                  </div>
                ))}
                <input value={newItem} placeholder="+ Thêm việc con rồi Enter" maxLength={200} enterKeyHint="done" aria-label="Thêm việc con" onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && newItem.trim()) { store.addItem(id, newItem); setNewItem(""); } }} />
              </>
            ) : <small className="hint">Lưu việc trước, sau đó thêm việc con.</small>}
          </div>

          {err && <p className="err" role="alert">{err}</p>}
          {id && (
            <div className="danger">
              {confirmDel
                ? <><span>Xóa việc này?</span> <button className="del" onClick={() => { store.deleteTask(id); onClose(); }}>Xóa</button> <button onClick={() => setConfirmDel(false)}>Không</button></>
                : <button className="del" onClick={() => setConfirmDel(true)}>Xóa việc</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

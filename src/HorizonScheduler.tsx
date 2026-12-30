import { useState } from "react";
import { api, errText, type HorizonPreview } from "./api";
import { Modal } from "./widgets";

export default function HorizonScheduler({ day, onClose, onApplied, notify }: {
  day:string; onClose:()=>void; onApplied:()=>void; notify:(s:string)=>void;
}) {
  const [start,setStart]=useState(day);
  const [days,setDays]=useState(7);
  const [context,setContext]=useState<""|"home"|"outside">("");
  const [preview,setPreview]=useState<HorizonPreview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const calculate=async()=>{
    setBusy(true);setError("");setPreview(null);
    try{setPreview(await api.previewHorizon(start,days,context||null));}
    catch(e){setError(errText(e));}finally{setBusy(false);}
  };
  const apply=async()=>{
    if(!preview||!confirm("Thêm các phiên đề xuất vào Daily? Các phiên hiện có sẽ được giữ nguyên."))return;
    setBusy(true);setError("");
    try{const r=await api.applyHorizon(preview.day,preview.days,preview.context);
      notify("Đã thêm "+r.sessions_created+" phiên vào Daily.");onApplied();onClose();
    }catch(e){setError(errText(e));}finally{setBusy(false);}
  };
  const total=preview?.previews.reduce((n,p)=>n+p.summary.allocated_minutes,0)??0;
  return <Modal title="Auto Schedule · Tuần / Tháng" onClose={onClose}>
    <div className="row-inline">
      <label className="fld">Từ ngày<input type="date" value={start} onChange={e=>{setStart(e.target.value);setPreview(null);}}/></label>
      <label className="fld">Khoảng lập lịch<select value={days} onChange={e=>{setDays(Number(e.target.value));setPreview(null);}}>
        <option value={7}>7 ngày</option><option value={14}>14 ngày</option><option value={30}>30 ngày</option><option value={31}>31 ngày</option>
      </select></label>
      <label className="fld">Ngữ cảnh mặc định<select value={context} onChange={e=>{setContext(e.target.value as typeof context);setPreview(null);}}>
        <option value="">Theo điều kiện có sẵn</option><option value="home">Ở nhà</option><option value="outside">Ở ngoài</option>
      </select></label>
    </div>
    <p className="hint">Xếp các Task chưa có ngày cố định vào thời gian khả dụng. Phiên đã có được giữ nguyên. Ngày nghỉ và giới hạn phiên của từng Task vẫn được áp dụng.</p>
    <button className="primary" disabled={busy||!start} onClick={calculate}>{busy?"Đang tính…":"Xem trước"}</button>
    {error&&<p role="alert">{error}</p>}
    {preview&&<div>
      <p><b>{total} phút</b> được đề xuất trong {preview.days} ngày.</p>
      {preview.previews.filter(p=>p.sessions.length>0).map(p=><section key={p.day}>
        <h4>{p.day}</h4>
        {p.sessions.map((s,i)=><div key={i}>{s.start_time}–{s.end_time} · {s.tasks.map(t=>(t.section||"Chưa phân Project")+" · "+t.title).join(", ")} · {s.duration_minutes}′</div>)}
      </section>)}
      {!total&&<p>Chưa có phiên phù hợp.</p>}
      {!!preview.remaining.length&&<section><h4>Chưa xếp hết</h4>{preview.remaining.map(t=><div key={t.task_id}>{t.title} · còn {t.remaining_minutes}′</div>)}</section>}
      <p className="hint">Áp dụng sẽ tính lại theo lịch hiện tại và khóa các phiên mới để giữ lịch đã chọn.</p>
      <button className="primary" disabled={busy||!total} onClick={apply}>Áp dụng lịch</button>
    </div>}
  </Modal>;
}

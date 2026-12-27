import { useMemo, useState } from "react";
import { Sheet } from "./ui";
import type { AvailabilityConfig, AvailabilityTemplate, AvailabilityType, AvailabilityException, WorkCategory, Store } from "./store";

const DAYS = ["T2","T3","T4","T5","T6","T7","CN"];
const TYPES: {value:AvailabilityType;label:string}[] = [
  {value:"deep_work",label:"Deep Work"},{value:"flexible",label:"Flexible"},{value:"passive",label:"Passive"},
  {value:"micro",label:"Micro"},{value:"low_focus",label:"Low Focus"},{value:"locked",label:"Locked"}
];
const makeId = () => crypto.randomUUID();
const TASKS:{value:WorkCategory;label:string}[]=[{value:"proactive",label:"Proactive"},{value:"preactive",label:"Preactive"},{value:"reactive",label:"Reactive"},{value:"active",label:"Active"}];
const defaultAllowed=(v:AvailabilityType):WorkCategory[]=>v==="deep_work"?["proactive","preactive"]:v==="flexible"||v==="passive"?["reactive","active"]:v==="locked"?[]:["active"];
const validTime = (v:string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const mins = (v:string) => Number(v.slice(0,2))*60+Number(v.slice(3,5));

export default function Availability({store,onClose}:{store:Store;onClose:()=>void}) {
  const [config,setConfig] = useState<AvailabilityConfig>(()=>store.getAvailabilityConfig());
  const [title,setTitle] = useState("");
  const [start,setStart] = useState("14:00");
  const [end,setEnd] = useState("16:00");
  const [type,setType] = useState<AvailabilityType>("deep_work");
  const [days,setDays] = useState<number[]>([1,2,3,4,5]);
  const [condition,setCondition] = useState<"any"|"home"|"outside">("any");
  const [capacity,setCapacity] = useState("");
  const [allowed,setAllowed] = useState<WorkCategory[]>(["proactive","preactive"]);
  const [exceptionDay,setExceptionDay] = useState(new Date().toLocaleDateString("en-CA"));
  const [exceptionNote,setExceptionNote] = useState("");
  const [error,setError] = useState("");
  const [editingId,setEditingId] = useState<string|null>(null);
  const [exceptionAction,setExceptionAction] = useState<"lock"|"replace"|"add">("lock");
  const [exceptionStart,setExceptionStart] = useState("09:00");
  const [exceptionEnd,setExceptionEnd] = useState("12:00");
  const [exceptionType,setExceptionType] = useState<AvailabilityType>("flexible");
  const [exceptionCondition,setExceptionCondition] = useState<"any"|"home"|"outside">("any");
  const [exceptionAllowed,setExceptionAllowed] = useState<AvailabilityException["allowed_task_types"]>(["reactive","active"]);
  const sorted = useMemo(()=>[...config.templates].sort((a,b)=>a.start_time.localeCompare(b.start_time)),[config.templates]);
  const change = (next:AvailabilityConfig) => { setConfig(next); store.saveAvailabilityConfig(next); };
  const toggleDay = (d:number) => setDays(old=>old.includes(d)?old.filter(x=>x!==d):old.concat(d).sort());
  const addTemplate = () => {
    if (!validTime(start)||!validTime(end)||mins(end)<=mins(start)) { setError("Giờ kết thúc phải sau giờ bắt đầu trong cùng ngày."); return; }
    if (!days.length) { setError("Chọn ít nhất một ngày trong tuần."); return; }
    const overlap = config.templates.some(t=>t.id!==editingId && t.enabled && days.some(d=>t.weekdays.includes(d)) && mins(start)<mins(t.end_time) && mins(end)>mins(t.start_time) && (condition==="any"||t.condition==="any"||condition===t.condition));
    if (overlap) { setError("Khoảng thời gian bị trùng với lịch đang bật. Hãy sửa lịch trùng trước."); return; }
    const row:AvailabilityTemplate={id:editingId??makeId(),title:title.trim(),start_time:start,end_time:end,weekdays:days,availability_type:type,
      capacity_minutes:capacity.trim()?Math.max(0,Math.min(1440,Number(capacity))):null,
      allowed_task_types:allowed as AvailabilityTemplate["allowed_task_types"],condition,enabled:true,active_from:"",active_until:"",sort_order:config.templates.length};
    change({...config,templates:editingId?config.templates.map(t=>t.id===editingId?row:t):config.templates.concat(row)}); setTitle("");setEditingId(null);setError("");
  };
  const addException = () => {
    const [ey,em,ed]=exceptionDay.split("-").map(Number); const exceptionDate=new Date(ey,em-1,ed);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exceptionDay)||exceptionDate.getFullYear()!==ey||exceptionDate.getMonth()!==em-1||exceptionDate.getDate()!==ed) { setError("Ngày ngoại lệ không hợp lệ."); return; }
    const fullDay=exceptionAction==="lock"&&!exceptionStart&&!exceptionEnd;
    if(!fullDay&&(!validTime(exceptionStart)||!validTime(exceptionEnd)||mins(exceptionEnd)<=mins(exceptionStart))){setError("Khoảng giờ ngoại lệ không hợp lệ.");return;}
    const clash=config.exceptions.some(x=>x.day===exceptionDay&&((x.action==="lock"&&!x.start_time&&!x.end_time)||fullDay||(mins(exceptionStart)<mins(x.end_time)&&mins(exceptionEnd)>mins(x.start_time)&&(exceptionCondition==="any"||x.condition==="any"||exceptionCondition===x.condition))));
    if(clash){setError("Ngoại lệ bị trùng với khoảng đã có trong ngày.");return;}
    const row:AvailabilityException={id:makeId(),day:exceptionDay,action:exceptionAction,start_time:fullDay?"":exceptionStart,end_time:fullDay?"":exceptionEnd,availability_type:exceptionAction==="lock"?"locked":exceptionType,
      capacity_minutes:null,allowed_task_types:exceptionAction==="lock"?[]:exceptionAllowed,condition:exceptionCondition,note:exceptionNote.trim()};
    change({...config,exceptions:config.exceptions.concat(row)});setExceptionNote("");setError("");
  };
  const labelType=(v:AvailabilityType)=>TYPES.find(x=>x.value===v)?.label??v;
  return <Sheet title="Lịch sinh hoạt & thời gian khả dụng" onClose={onClose}>
    <div className="availability">
      <p className="hint">Thiết lập các khoảng thời gian có thể làm việc. Đây là dữ liệu đầu vào cho Auto Scheduler, chưa tự tạo Daily Schedule.</p>
      <h3>Lịch tuần</h3>
      {sorted.length===0?<p className="hint">Chưa có khoảng thời gian nào. Thêm lịch bên dưới.</p>:sorted.map(t=><div className="availability-row" key={t.id}>
        <div className="availability-row-main"><b>{t.start_time}–{t.end_time} · {labelType(t.availability_type)}</b>
          <small>{t.title||"Không có ghi chú"} · {t.weekdays.map(d=>DAYS[d-1]).join(", ")}{t.condition!=="any"?" · "+(t.condition==="home"?"Ở nhà":"Ở ngoài"):""}</small>
          <small>Cho phép: {t.allowed_task_types.map(x=>TASKS.find(y=>y.value===x)?.label??x).join(", ")||"Không có"}</small></div>
        <button className="pill move" onClick={()=>change({...config,templates:config.templates.map(x=>x.id===t.id?{...x,enabled:!x.enabled}:x)})}>{t.enabled?"Đang bật":"Đã tắt"}</button>
        <button className="pill move" onClick={()=>{setEditingId(t.id);setTitle(t.title);setStart(t.start_time);setEnd(t.end_time);setType(t.availability_type);setDays([...t.weekdays]);setCondition(t.condition);setCapacity(t.capacity_minutes===null?"":String(t.capacity_minutes));setAllowed([...t.allowed_task_types]);}}>Sửa</button>
        <button className="icon" aria-label="Xóa lịch" onClick={()=>change({...config,templates:config.templates.filter(x=>x.id!==t.id)})}>×</button>
      </div>)}
      <div className="availability-form">
        <label>Tên / ghi chú<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Ví dụ: Focus work, chăm sóc con…" /></label>
        <div className="availability-grid"><label>Bắt đầu<input type="time" value={start} onChange={e=>setStart(e.target.value)} /></label><label>Kết thúc<input type="time" value={end} onChange={e=>setEnd(e.target.value)} /></label></div>
        <label>Đặc tính khung giờ<select value={type} onChange={e=>{const v=e.target.value as AvailabilityType;setType(v);setAllowed(defaultAllowed(v));}}>{TYPES.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        <label>Ngữ cảnh<select value={condition} onChange={e=>setCondition(e.target.value as typeof condition)}><option value="any">Không phụ thuộc địa điểm</option><option value="home">Ở nhà</option><option value="outside">Ở ngoài</option></select></label>
        <label>Giới hạn thời gian làm việc (phút, để trống = không giới hạn)<input type="number" min="0" max="1440" value={capacity} onChange={e=>setCapacity(e.target.value)} placeholder="Ví dụ: 30" /></label>
        <div><span className="hint">Ngày áp dụng</span><div className="chips wrap">{DAYS.map((d,i)=><button type="button" key={d} className={days.includes(i+1)?"chip on":"chip"} onClick={()=>toggleDay(i+1)}>{d}</button>)}</div></div>
        <div><span className="hint">Loại công việc được phép</span><div className="chips wrap">{TASKS.map(t=><button type="button" key={t.value} className={allowed.includes(t.value)?"chip on":"chip"} onClick={()=>setAllowed(old=>old.includes(t.value)?old.filter(x=>x!==t.value):[...old,t.value])}>{t.label}</button>)}</div></div>
        <button className="primary" onClick={addTemplate}>{editingId?"Lưu thay đổi":"Thêm khoảng thời gian"}</button>
        {editingId&&<button className="secondary" onClick={()=>{setEditingId(null);setTitle("");setStart("14:00");setEnd("16:00");setType("deep_work");setDays([1,2,3,4,5]);setCondition("any");setCapacity("");setAllowed(["proactive","preactive"]);}}>Hủy chỉnh sửa</button>}
      </div>
      <h3>Ngoại lệ theo ngày</h3>
      <p className="hint">Có thể khóa cả ngày, khóa một khoảng giờ, thay thế lịch tuần hoặc bổ sung thời gian khả dụng riêng cho ngày đó.</p>
      {config.exceptions.map(x=><div className="availability-row" key={x.id}><div className="availability-row-main"><b>{x.day} · {x.start_time&&x.end_time?x.start_time+"–"+x.end_time:"Cả ngày"} · {x.action==="lock"?"Khóa":x.action==="replace"?"Thay thế":"Bổ sung"}</b><small>{x.note||"Ngày ngoại lệ"}</small></div>
        <button className="icon" aria-label="Xóa ngoại lệ" onClick={()=>change({...config,exceptions:config.exceptions.filter(y=>y.id!==x.id)})}>×</button></div>)}
      <div className="availability-form"><label>Ngày<input type="date" value={exceptionDay} onChange={e=>setExceptionDay(e.target.value)} /></label>
        <label>Hành động<select value={exceptionAction} onChange={e=>setExceptionAction(e.target.value as "lock"|"replace"|"add")}><option value="lock">Khóa thời gian</option><option value="replace">Thay thế lịch tuần</option><option value="add">Bổ sung thời gian khả dụng</option></select></label>
        <div className="availability-grid"><label>Bắt đầu<input type="time" value={exceptionStart} onChange={e=>setExceptionStart(e.target.value)} /></label><label>Kết thúc<input type="time" value={exceptionEnd} onChange={e=>setExceptionEnd(e.target.value)} /></label></div>
        {exceptionAction!=="lock"&&<label>Đặc tính khung giờ<select value={exceptionType} onChange={e=>{const v=e.target.value as AvailabilityType;setExceptionType(v);setExceptionAllowed(defaultAllowed(v));}}>{TYPES.filter(x=>x.value!=="locked").map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>}
        {exceptionAction!=="lock"&&<label>Ngữ cảnh<select value={exceptionCondition} onChange={e=>setExceptionCondition(e.target.value as typeof exceptionCondition)}><option value="any">Mọi ngữ cảnh</option><option value="home">Ở nhà</option><option value="outside">Ở ngoài</option></select></label>}
        <label className="check"><input type="checkbox" checked={exceptionAction==="lock"&&!exceptionStart&&!exceptionEnd} onChange={e=>{if(e.target.checked){setExceptionStart("");setExceptionEnd("");}else{setExceptionStart("09:00");setExceptionEnd("12:00");}}} disabled={exceptionAction!=="lock"} /> Khóa cả ngày</label>
        <div><span className="hint">Loại công việc được phép</span><div className="chips wrap">{TASKS.map(t=><button type="button" key={t.value} className={exceptionAllowed.includes(t.value)?"chip on":"chip"} onClick={()=>setExceptionAllowed(old=>old.includes(t.value)?old.filter(x=>x!==t.value):[...old,t.value])}>{t.label}</button>)}</div></div>
        <label>Ghi chú<input value={exceptionNote} onChange={e=>setExceptionNote(e.target.value)} placeholder="Ví dụ: đi chơi cùng gia đình" /></label>
        <button className="secondary" onClick={addException}>Thêm ngoại lệ</button></div>
      {error&&<p className="err">{error}</p>}
      <p className="hint">Thay đổi được lưu và đồng bộ qua tài khoản PersonalOS. Không thay đổi Task hoặc lịch Daily hiện có.</p>
      <button className="primary" onClick={onClose}>Hoàn tất</button>
    </div>
  </Sheet>;
}

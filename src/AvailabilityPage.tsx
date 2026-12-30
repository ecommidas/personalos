import { useEffect, useMemo, useState } from "react";
import { api, errText } from "./api";
import { parseAvailability, templatesConflict, dailyAvailabilitySample, activityColors, availabilityColor, allowedCategoriesForAvailability, normalizeAvailabilityType, normalizeAllowedTaskTypes, taskCategoryLabels, type Template, type AvailabilityType, type TaskType, type Condition, type AvailabilityColor } from "./availabilityImport";

type Exception = { id:string; day:string; action:"lock"|"replace"|"add"; start_time:string; end_time:string; availability_type:AvailabilityType; capacity_minutes:number|null; allowed_task_types:TaskType[]; condition:Condition; note:string; };
type Config = {templates:Template[];exceptions:Exception[]};
const DAYS=["T2","T3","T4","T5","T6","T7","CN"];
const TYPES:{value:AvailabilityType;label:string}[]=[{value:"deep_work",label:"Deep Work"},{value:"micro",label:"Micro"},{value:"passive",label:"Passive"},{value:"locked",label:"Locked"}];
const TASKS:{value:TaskType;label:string}[]=Object.entries(taskCategoryLabels).map(([value,label])=>({value:value as TaskType,label}));
const blank:Config={templates:[],exceptions:[]};
const newId=()=>crypto.randomUUID();
const timeOk=(s:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const mins=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
const dateOk=(s:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const [y,m,d]=s.split("-").map(Number);const v=new Date(y,m-1,d);return v.getFullYear()===y&&v.getMonth()===m-1&&v.getDate()===d;};
const conditionClashes=(a:Condition,b:Condition)=>a==="any"||b==="any"||a===b;
const defaultTemplate=():Template=>({id:"",title:"",start_time:"14:00",end_time:"16:00",weekdays:[1,2,3,4,5],availability_type:"deep_work",capacity_minutes:null,allowed_task_types:["proactive","preactive"],condition:"any",enabled:true,active_from:"",active_until:"",sort_order:0});
const defaultException=(day:string):Exception=>({id:newId(),day,action:"lock",start_time:"",end_time:"",availability_type:"locked",capacity_minutes:null,allowed_task_types:[],condition:"any",note:""});

export default function AvailabilityPage({notify}:{notify:(message:string)=>void}) {
 const [config,setConfig]=useState<Config>(blank),[loaded,setLoaded]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState("");
 const [editingId,setEditingId]=useState<string|null>(null),[draft,setDraft]=useState<Template>(defaultTemplate);
 const [importOpen,setImportOpen]=useState(false),[importText,setImportText]=useState("");
 const imported=useMemo(()=>parseAvailability(importText),[importText]);
 const importConflicts=useMemo(()=>imported.rows.filter(r=>config.templates.some(t=>templatesConflict(t,r))),[imported,config.templates]);
 const importFile=async(file:File|undefined)=>{
  if(!file)return;
  if(file.size>256000){setError("File vượt quá 256 KB.");return;}
  try{setImportText(await file.text());setError("");}catch{setError("Không đọc được file.");}
 };
 const saveImport=async()=>{
  if(!imported.rows.length||imported.errors.length||importConflicts.length)return;
  if(await persist({...config,templates:[...config.templates,...imported.rows]})){setImportOpen(false);setImportText("");}
 };
 const [exDay,setExDay]=useState(new Date().toLocaleDateString("en-CA")),[exAction,setExAction]=useState<Exception["action"]>("lock");
 const [exStart,setExStart]=useState("09:00"),[exEnd,setExEnd]=useState("12:00"),[exType,setExType]=useState<AvailabilityType>("micro");
 const [exCondition,setExCondition]=useState<Condition>("any"),[exAllowed,setExAllowed]=useState<TaskType[]>(["reactive","active"]),[exNote,setExNote]=useState("");
 useEffect(()=>{api.availabilityConfig().then(raw=>{try{const v=JSON.parse(raw) as Partial<Config>;setConfig({
  templates:Array.isArray(v.templates)?v.templates.map(t=>({...t,availability_type:normalizeAvailabilityType(t.availability_type),allowed_task_types:normalizeAllowedTaskTypes(t.allowed_task_types)})):[],
  exceptions:Array.isArray(v.exceptions)?v.exceptions.map(e=>({...e,availability_type:normalizeAvailabilityType(e.availability_type),allowed_task_types:normalizeAllowedTaskTypes(e.allowed_task_types)})):[],
 });}catch{setError("Không đọc được cấu hình Availability.");}}).catch(e=>setError(errText(e))).finally(()=>setLoaded(true));},[]);
 const sorted=useMemo(()=>[...config.templates].sort((a,b)=>a.start_time.localeCompare(b.start_time)),[config.templates]);
 const persist=async(next:Config):Promise<boolean>=>{setSaving(true);setError("");try{await api.saveAvailabilityConfig(JSON.stringify(next));setConfig(next);notify("Đã lưu lịch sinh hoạt.");return true;}catch(e){setError(errText(e));return false;}finally{setSaving(false);}};
 const toggle=(list:TaskType[],v:TaskType)=>list.includes(v)?list.filter(x=>x!==v):[...list,v];
 const updateDraft=<K extends keyof Template,>(key:K,value:Template[K])=>setDraft(d=>({...d,[key]:value}));
 const saveTemplate=async()=>{
  if(!timeOk(draft.start_time)||!(timeOk(draft.end_time)||draft.end_time==="24:00")||mins(draft.end_time)<=mins(draft.start_time)){setError("Giờ kết thúc phải sau giờ bắt đầu trong cùng ngày.");return;}
  if(!draft.weekdays.length){setError("Chọn ít nhất một ngày trong tuần.");return;}
  if(draft.availability_type!=="locked"&&!draft.allowed_task_types.length){setError("Chọn ít nhất một loại Task được phép.");return;}
  if((draft.active_from&&!dateOk(draft.active_from))||(draft.active_until&&!dateOk(draft.active_until))){setError("Ngày áp dụng không hợp lệ.");return;}
  if(draft.active_from&&draft.active_until&&draft.active_from>draft.active_until){setError("Ngày kết thúc phải sau ngày bắt đầu.");return;}
  const overlap=config.templates.some(t=>t.id!==draft.id&&t.enabled&&draft.enabled&&draft.weekdays.some(d=>t.weekdays.includes(d))&&mins(draft.start_time)<mins(t.end_time)&&mins(draft.end_time)>mins(t.start_time)&&conditionClashes(draft.condition,t.condition));
  if(overlap){setError("Khoảng giờ bị trùng với lịch đang bật có cùng ngữ cảnh.");return;}
  const row={...draft,id:draft.id||newId(),sort_order:draft.sort_order||config.templates.length};
  if(await persist({...config,templates:draft.id?config.templates.map(t=>t.id===draft.id?row:t):[...config.templates,row]})){setEditingId(null);setDraft(defaultTemplate());}
 };
 const addException=async()=>{
  if(!dateOk(exDay)){setError("Ngày ngoại lệ không hợp lệ.");return;}
  const fullDay=exAction==="lock"&&!exStart&&!exEnd;
  if(!fullDay&&(!timeOk(exStart)||!timeOk(exEnd)||mins(exEnd)<=mins(exStart))){setError("Khoảng giờ ngoại lệ không hợp lệ.");return;}
  if(exAction!=="lock"&&!exAllowed.length){setError("Chọn loại Task được phép.");return;}
  const clash=config.exceptions.some(x=>x.day===exDay&&((x.action==="lock"&&!x.start_time&&!x.end_time)||fullDay||(mins(exStart)<mins(x.end_time)&&mins(exEnd)>mins(x.start_time)&&conditionClashes(exCondition,x.condition))));
  if(clash){setError("Ngoại lệ bị trùng với khoảng đã có trong ngày.");return;}
  const row:Exception={...defaultException(exDay),action:exAction,start_time:fullDay?"":exStart,end_time:fullDay?"":exEnd,availability_type:exAction==="lock"?"locked":exType,allowed_task_types:exAction==="lock"?[]:exAllowed,condition:exCondition,note:exNote.trim()};
  if(await persist({...config,exceptions:[...config.exceptions,row]})){setExNote("");setError("");}
 };
 const templateEditor=()=> <div className="availability-template-editor">
   <h3>{draft.id?"Chỉnh sửa khoảng thời gian":"Khoảng thời gian mới"}</h3>
   <div className="grid-form">
    <label>Tên / ghi chú<input value={draft.title} onChange={e=>updateDraft("title",e.target.value)} /></label>
    <label>Nhóm màu trong Daily<select value={availabilityColor(draft)} onChange={e=>updateDraft("color_key",e.target.value as AvailabilityColor)}>{activityColors.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
    <label>Đặc tính khung giờ<select value={draft.availability_type} onChange={e=>{const v=e.target.value as AvailabilityType;setDraft(d=>({...d,availability_type:v,allowed_task_types:allowedCategoriesForAvailability(v)}));}}>{TYPES.map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
    <label>Bắt đầu<input type="time" value={draft.start_time} onChange={e=>updateDraft("start_time",e.target.value)} /></label>
    <label>Kết thúc<input type="time" value={draft.end_time==="24:00"?"00:00":draft.end_time} onChange={e=>updateDraft("end_time",e.target.value==="00:00"?"24:00":e.target.value)} /></label>
    <label>Ngữ cảnh<select value={draft.condition} onChange={e=>updateDraft("condition",e.target.value as Condition)}><option value="any">Mọi ngữ cảnh</option><option value="home">Ở nhà</option><option value="outside">Ở ngoài</option></select></label>
    <label>Giới hạn công việc (phút)<input type="number" min={0} max={1440} value={draft.capacity_minutes??""} onChange={e=>updateDraft("capacity_minutes",e.target.value===""?null:Math.max(0,Math.min(1440,Math.round(Number(e.target.value)||0))))} placeholder="Không giới hạn" /></label>
    <label>Áp dụng từ ngày<input type="date" value={draft.active_from} onChange={e=>updateDraft("active_from",e.target.value)} /></label>
    <label>Áp dụng đến ngày<input type="date" value={draft.active_until} onChange={e=>updateDraft("active_until",e.target.value)} /></label>
   </div>
   <p className="hint">Ngày trong tuần</p><div className="chips">{DAYS.map((d,i)=>{const selected=draft.weekdays.includes(i+1);return <button type="button" key={d} aria-pressed={selected} className={selected?"chipbtn on":"chipbtn"} onClick={()=>updateDraft("weekdays",selected?draft.weekdays.filter(x=>x!==i+1):[...draft.weekdays,i+1].sort())}>{d}</button>;})}</div>
   <p className="hint">Loại công việc được phép trong khung này</p><div className="chips">{TASKS.map(t=>{const selected=draft.allowed_task_types.includes(t.value);return <button type="button" key={t.value} aria-pressed={selected} className={selected?"chipbtn on":"chipbtn"} onClick={()=>updateDraft("allowed_task_types",toggle(draft.allowed_task_types,t.value))}>{t.label}</button>;})}</div>
   {error&&<p className="err" role="alert">{error}</p>}
   <label className="check"><input type="checkbox" checked={draft.enabled} onChange={e=>updateDraft("enabled",e.target.checked)} /> Bật khoảng thời gian này</label>
   <div className="actions"><button className="primary" disabled={saving} onClick={saveTemplate}>Lưu khoảng thời gian</button><button disabled={saving} onClick={()=>{setEditingId(null);setError("");}}>Hủy</button></div>
  </div>;
 if(!loaded)return <section className="panel"><p className="empty">Đang tải lịch sinh hoạt…</p></section>;
 return <section className="panel">
  <h2>Lịch sinh hoạt & thời gian khả dụng</h2>
  <p className="hint">Thiết lập thời gian có thể làm việc theo tuần và ngoại lệ từng ngày. Khoảng Locked không được Scheduler sử dụng. Cấu hình này chưa tự tạo lịch Daily.</p>
  <div className="actions"><button onClick={()=>{setDraft(defaultTemplate());setEditingId("new");setError("");}}>Thêm khoảng thời gian</button><button onClick={()=>{setImportOpen(v=>!v);setError("");}}>Import TXT / CSV</button></div>
  {editingId==="new"&&<article className="panel sub">{templateEditor()}</article>}
  {importOpen&&<div className="panel sub">
   <h3>Nhập lịch sinh hoạt theo tuần</h3>
   <p className="hint">Mỗi dòng gồm thời gian | tên | loại | giới hạn phút | ngữ cảnh | ngày trong tuần. Có thể dùng dấu phẩy, chấm phẩy hoặc tab với dòng tiêu đề. Ngày là all hoặc 1–7, cách nhau bằng dấu cách. Dùng 24:00 cho cuối ngày.</p>
   <div className="actions"><label>Chọn file TXT/CSV <input type="file" accept=".txt,.csv,text/plain,text/csv" onChange={e=>void importFile(e.target.files?.[0])}/></label><button onClick={()=>setImportText(dailyAvailabilitySample)}>Nạp lịch sinh hoạt mẫu</button></div>
   <textarea aria-label="Nội dung lịch nhập" rows={10} style={{width:"100%"}} value={importText} onChange={e=>setImportText(e.target.value)} placeholder="07:20-08:00 | Rảnh tập trung | deep_work | - | any | all"/>
   <div className="actions"><button className="primary" disabled={saving||!imported.rows.length||!!imported.errors.length||!!importConflicts.length} onClick={saveImport}>Lưu các khoảng nhập</button></div>
   {imported.errors.map((e,i)=><p className="err" key={i}>{e}</p>)}
   {!!importConflicts.length&&<p className="err">Trùng lịch đã lưu: {importConflicts.map(x=>x.title).join(", ")}. Hãy sửa các dòng trùng trước khi nhập.</p>}
   {!!imported.rows.length&&<><p className="hint">Xem trước {imported.rows.length} khoảng. Lịch hiện có được giữ nguyên.</p>
    {imported.rows.map(r=><p className="hint" key={r.id}>{r.start_time}–{r.end_time} · {r.title} · {TYPES.find(t=>t.value===r.availability_type)?.label} · {r.condition} · {r.capacity_minutes===null?"không giới hạn":r.capacity_minutes+" phút"}</p>)}</>}
   <p className="hint">Lịch mẫu dùng cả tuần. Các giới hạn phút là ước lượng theo mô tả. Khung ở nhà và ở ngoài cần chọn ngữ cảnh khi xem lịch. Kiểm tra trước khi lưu.</p>
   <div className="actions"><button className="primary" disabled={saving||!imported.rows.length||!!imported.errors.length||!!importConflicts.length} onClick={saveImport}>Lưu các khoảng nhập</button><button onClick={()=>setImportOpen(false)}>Hủy</button></div>
  </div>}
  <h2 className="sec">Lịch tuần</h2>
  {sorted.length===0?<p className="empty">Chưa có lịch tuần. Hãy thêm các khoảng sinh hoạt.</p>:sorted.map(t=><article className={`panel sub availability-color-${t.availability_type}`} key={t.id}>
   {editingId===t.id?templateEditor():<>
    <div className="row-between"><b>{t.start_time}–{t.end_time} · {TYPES.find(x=>x.value===t.availability_type)?.label??t.availability_type}</b><span className="muted">{t.enabled?"Đang bật":"Đã tắt"}</span></div>
    <p className="hint">{(t.title||"Không có ghi chú")+" · "+t.weekdays.map(d=>DAYS[d-1]).join(", ")+" · "+(t.condition==="any"?"Mọi ngữ cảnh":t.condition==="home"?"Ở nhà":"Ở ngoài")+(t.capacity_minutes!==null?" · tối đa "+t.capacity_minutes+" phút":"")}</p>
    <p className="hint"><span className="daily-color-legend"><span><i style={{background:activityColors.find(c=>c.key===availabilityColor(t))?.hex}}/>{activityColors.find(c=>c.key===availabilityColor(t))?.label}</span></span></p>
    <p className="hint">Cho phép loại việc: {normalizeAllowedTaskTypes(t.allowed_task_types).map(x=>TASKS.find(y=>y.value===x)?.label??x).join(", ")||"Không có"}</p>
    <div className="actions"><button onClick={()=>{setDraft({...t});setEditingId(t.id);setError("");}}>Chỉnh sửa</button><button onClick={()=>persist({...config,templates:config.templates.map(x=>x.id===t.id?{...x,enabled:!x.enabled}:x)})}>{t.enabled?"Tắt":"Bật"}</button><button onClick={()=>persist({...config,templates:config.templates.filter(x=>x.id!==t.id)})}>Xóa</button></div>
   </>}
  </article>)}
  <h2 className="sec">Ngoại lệ theo ngày</h2>
  <p className="hint">Khóa cả ngày hoặc thay đổi một khoảng giờ cụ thể bằng cách khóa, thay thế hay bổ sung thời gian khả dụng.</p>
  {config.exceptions.map(x=><article className="panel sub" key={x.id}><div className="row-between"><b>{x.day} · {x.start_time&&x.end_time?x.start_time+"–"+x.end_time:"Cả ngày"}</b><span className="muted">{x.action==="lock"?"Khóa":x.action==="replace"?"Thay thế":"Bổ sung"}</span></div><p className="hint">{x.note||"Không có ghi chú"}{x.action!=="lock"?" · "+(TYPES.find(t=>t.value===x.availability_type)?.label??x.availability_type):""}</p><div className="actions"><button onClick={()=>persist({...config,exceptions:config.exceptions.filter(y=>y.id!==x.id)})}>Xóa ngoại lệ</button></div></article>)}
  <div className="panel sub"><h3>Thêm ngoại lệ</h3><div className="grid-form">
   <label>Ngày<input type="date" value={exDay} onChange={e=>setExDay(e.target.value)} /></label>
   <label>Hành động<select value={exAction} onChange={e=>setExAction(e.target.value as Exception["action"])}><option value="lock">Khóa thời gian</option><option value="replace">Thay thế lịch tuần</option><option value="add">Bổ sung thời gian khả dụng</option></select></label>
   <label>Bắt đầu<input type="time" value={exStart} onChange={e=>setExStart(e.target.value)} /></label><label>Kết thúc<input type="time" value={exEnd} onChange={e=>setExEnd(e.target.value)} /></label>
   {exAction!=="lock"&&<><label>Đặc tính khung giờ<select value={exType} onChange={e=>{const v=e.target.value as AvailabilityType;setExType(v);setExAllowed(allowedCategoriesForAvailability(v));}}>{TYPES.filter(x=>x.value!=="locked").map(x=><option key={x.value} value={x.value}>{x.label}</option>)}</select></label><label>Ngữ cảnh<select value={exCondition} onChange={e=>setExCondition(e.target.value as Condition)}><option value="any">Mọi ngữ cảnh</option><option value="home">Ở nhà</option><option value="outside">Ở ngoài</option></select></label></>}
   <label>Ghi chú<input value={exNote} onChange={e=>setExNote(e.target.value)} /></label>
  </div>
  <label className="check"><input type="checkbox" checked={exAction==="lock"&&!exStart&&!exEnd} onChange={e=>{if(e.target.checked){setExStart("");setExEnd("");}else{setExStart("09:00");setExEnd("12:00");}}} disabled={exAction!=="lock"} /> Khóa cả ngày</label>
  {exAction!=="lock"&&<><p className="hint">Loại công việc được phép trong khung này</p><div className="chips">{TASKS.map(t=>{const selected=exAllowed.includes(t.value);return <button type="button" key={t.value} aria-pressed={selected} className={selected?"chipbtn on":"chipbtn"} onClick={()=>setExAllowed(old=>toggle(old,t.value))}>{t.label}</button>;})}</div></>}
  <div className="actions"><button className="primary" disabled={saving} onClick={addException}>Thêm ngoại lệ</button></div></div>
  {error&&editingId===null&&<p className="err" role="alert">{error}</p>}<p className="hint">{saving?"Đang lưu…":"Lịch được lưu trong dữ liệu đồng bộ và hiển thị theo nhóm màu trong Daily."}</p>
 </section>;
}

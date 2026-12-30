import { getPalette } from "../shared/palette";
export type TaskType = "proactive" | "reactive" | "active" | "preactive";
export type AvailabilityType = "deep_work" | "micro" | "passive" | "locked";
export type Condition = "any" | "home" | "outside";
export const activityColors = [
 {key:"blue",label:"Học tập",get hex(){return getPalette().colors.blue}},
 {key:"red",label:"Công việc",get hex(){return getPalette().colors.red}},
 {key:"green",label:"Đời sống",get hex(){return getPalette().colors.green}},
 {key:"white",label:"Giá trị",get hex(){return getPalette().colors.white}},
 {key:"yellow",label:"Gia đình",get hex(){return getPalette().colors.yellow}},
] as const;
export type AvailabilityColor = typeof activityColors[number]["key"];
export type Template = {id:string; title:string; start_time:string; end_time:string; weekdays:number[]; availability_type:AvailabilityType; capacity_minutes:number|null; allowed_task_types:TaskType[]; condition:Condition; enabled:boolean; active_from:string; active_until:string; sort_order:number; color_key?:AvailabilityColor};
export const taskCategoryLabels:Record<TaskType,string>={proactive:"Proactive",reactive:"Reactive",active:"Active",preactive:"Preactive"};
export function normalizeAvailabilityType(value:unknown):AvailabilityType {
 const key=String(value??"").trim().toLowerCase().replace(/_/g," ");
 if(key==="deep work"||key==="tập trung")return "deep_work";
 if(key==="passive")return "passive";
 if(key==="locked"||key==="kín")return "locked";
 return "micro";
}
export function allowedCategoriesForAvailability(type:AvailabilityType):TaskType[]{
 if(type==="locked")return [];
 if(type==="deep_work")return ["proactive","preactive"];
 if(type==="passive")return ["reactive","active"];
 return ["active"];
}
export function normalizeAllowedTaskTypes(values:unknown):TaskType[]{
 if(!Array.isArray(values))return [];
 const result=new Set<TaskType>();
 for(const value of values){
  if(["proactive","reactive","active","preactive"].includes(String(value)))result.add(value as TaskType);
  else if(value==="deep_work"){result.add("proactive");result.add("preactive");}
  else if(value==="flexible")result.add("reactive");
  else if(value==="micro")result.add("active");
 }
 return [...result];
}
export function availabilityColor(t:{title:string;availability_type:AvailabilityType;color_key?:AvailabilityColor}):AvailabilityColor {
 if(activityColors.some(c=>c.key===t.color_key))return t.color_key!;
 if(/bé|gia đình|chăm con/i.test(t.title))return "yellow";
 if(t.availability_type==="passive"||/tiếng anh|học/i.test(t.title))return "blue";
 if(t.availability_type==="deep_work")return "red";
 return "green";
}

const types:AvailabilityType[]=["deep_work","micro","passive","locked"];
const aliases:Record<string,AvailabilityType>={ "deep work":"deep_work", "tập trung":"deep_work", "flexible":"micro", "linh hoạt":"micro", "low focus":"micro", "ít tập trung":"micro", "passive":"passive", "micro":"micro", "locked":"locked", "kín":"locked" };
const norm=(s:string)=>s.trim().toLowerCase().replace(/_/g," ");
const minute=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5));
function clock(s:string):string {
 const m=s.trim().match(/^(\d{1,2})(?:[:hH](\d{0,2}))?$/);
 if(!m) return "";
 const h=Number(m[1]), n=Number(m[2]||0);
 return (h<24&&n<60||h===24&&n===0) ? String(h).padStart(2,"0")+":"+String(n).padStart(2,"0") : "";
}
function fields(line:string,sep:string):string[] {
 const out:string[]=[];let v="",quoted=false;
 for(let i=0;i<line.length;i++){
  const c=line[i];
  if(c==='"'&&quoted&&line[i+1]==='"'){v+='"';i++;}
  else if(c==='"')quoted=!quoted;
  else if(c===sep&&!quoted){out.push(v.trim());v="";}
  else v+=c;
 }
 if(quoted)throw new Error("Dấu ngoặc kép chưa đóng");
 out.push(v.trim());return out;
}
export function templatesConflict(a:Template,b:Template):boolean {
 return a.enabled&&b.enabled&&a.weekdays.some(d=>b.weekdays.includes(d))&&
  (a.condition==="any"||b.condition==="any"||a.condition===b.condition)&&
  (!a.active_until||!b.active_from||a.active_until>=b.active_from)&&
  (!b.active_until||!a.active_from||b.active_until>=a.active_from)&&
  minute(a.start_time)<minute(b.end_time)&&minute(b.start_time)<minute(a.end_time);
}
export function parseAvailability(raw:string):{rows:Template[];errors:string[]} {
 const rows:Template[]=[],errors:string[]=[];
 const lines=raw.replace(/^\uFEFF/,"").split(/\r?\n/);
 let sep=",";
 lines.forEach((line,index)=>{
  if(!line.trim()||line.trim().startsWith("#"))return;
  try{
   if(/^\s*(thời gian|time|start_time)[,;\t|]/i.test(line)){
    sep=line.includes("\t")?"\t":line.includes(";")?";":line.includes("|")?"|":",";
    return;
   }
   const delim=line.includes("\t")?"\t":line.includes("|")?"|":sep;
   const [range,title,kind,cap,context,days]=fields(line,delim);
   const pair=(range||"").split(/\s*[-–—]\s*/);
   const start=clock(pair[0]||""),end=clock(pair[1]||"");
   if(pair.length!==2||!start||!end||minute(start)>=minute(end))throw new Error("Giờ phải tăng trong cùng ngày, dùng 24:00 cho cuối ngày");
   if(!title)throw new Error("Thiếu tên");
   const k=norm(kind||"");const type=types.find(t=>norm(t)===k)||aliases[k];
   if(!type)throw new Error("Loại thời gian không hợp lệ");
   const condition=({any:"any",home:"home",outside:"outside","mọi ngữ cảnh":"any","ở nhà":"home","ở ngoài":"outside"} as Record<string,Condition>)[norm(context||"any")];
   if(!condition)throw new Error("Ngữ cảnh phải là any, home hoặc outside");
   const weekdays=!days||days==="all"?[1,2,3,4,5,6,7]:days.split(/[ /]+/).map(Number);
   if(weekdays.some(d=>!Number.isInteger(d)||d<1||d>7))throw new Error("Ngày trong tuần phải từ 1 đến 7");
   const capacity=cap&&cap!=="-"?Number(cap):null;
   if(capacity!==null&&(!Number.isInteger(capacity)||capacity<0||capacity>minute(end)-minute(start)))throw new Error("Giới hạn phút vượt khoảng giờ");
   const allowed=allowedCategoriesForAvailability(type);
   const row:Template={id:crypto.randomUUID(),title,start_time:start,end_time:end,weekdays:[...new Set(weekdays)],availability_type:type,capacity_minutes:capacity,allowed_task_types:allowed,condition,enabled:true,active_from:"",active_until:"",sort_order:index};
   if(rows.some(x=>templatesConflict(x,row)))throw new Error("Trùng giờ với dòng trước cùng ngữ cảnh");
   rows.push(row);
  }catch(e){errors.push("Dòng "+(index+1)+": "+(e instanceof Error?e.message:String(e)));}
 });
 return {rows,errors};
}

export const dailyAvailabilitySample = `# Thời gian | Tên | Loại | Giới hạn phút | Ngữ cảnh | Ngày (all hoặc 1–7)
06:00-06:30 | Dậy và vệ sinh cá nhân, rảnh 10–15 phút | micro | 10 | any | all
06:30-07:15 | Chăm bé và chuẩn bị ăn sáng | locked | - | any | all
07:20-08:00 | Rảnh tập trung | deep_work | - | any | all
08:00-09:00 | Chăm bé và chuẩn bị ăn sáng | locked | - | any | all
09:00-10:30 | Chơi ở nhà, tối đa 60 phút gián đoạn | micro | 60 | home | all
09:00-10:30 | Ra ngoài, có thể nghe tiếng Anh | passive | - | outside | all
10:30-11:00 | Chuẩn bị bữa trưa | locked | - | any | all
11:00-11:30 | Rảnh tay | micro | - | any | all
11:30-13:30 | Chăm bé, tối đa 3 block 5–10 phút | micro | 30 | any | all
13:30-14:00 | Ru bé ngủ, ăn và nghỉ trưa | locked | - | any | all
14:00-16:00 | Rảnh tập trung | deep_work | - | any | all
16:00-17:30 | Chăm và tắm bé, 1–2 block ngắn | micro | 20 | any | all
17:30-19:30 | Tắm và nấu cơm, 1–2 block ngắn | micro | 20 | any | all
19:30-21:00 | Cho bé ăn, 3 block ngắn | micro | 30 | any | all
21:00-24:00 | Theo dõi mint NFT tự động, ít tập trung | micro | 30 | any | all
00:00-00:30 | Theo dõi mint NFT tiếp | micro | 10 | any | all`;

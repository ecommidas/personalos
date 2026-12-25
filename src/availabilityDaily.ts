import { availabilityColor, type AvailabilityColor, type AvailabilityType, type Condition, type Template } from "./availabilityImport";

type Exception = {
 id:string; day:string; action:"lock"|"replace"|"add"; start_time:string; end_time:string;
 availability_type:AvailabilityType; condition:Condition; capacity_minutes:number|null; note:string;
};
export type AvailabilityConfig={templates:Template[];exceptions:Exception[]};
export type DailyAvailability={
 key:string; title:string; start:number; end:number; kind:AvailabilityType; condition:Condition; capacity:number|null; color:AvailabilityColor;
};
const minutes=(s:string):number=>{
 if(!/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(s))return -1;
 return Number(s.slice(0,2))*60+Number(s.slice(3,5));
};
export const availabilityClock=(n:number)=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
export const availabilityLabels:Record<AvailabilityType,string>={
 deep_work:"Deep Work",flexible:"Flexible",passive:"Passive",micro:"Micro",low_focus:"Low Focus",locked:"Khóa",
};
export function availabilityForDay(config:AvailabilityConfig,day:string):DailyAvailability[]{
 const date=new Date(day+"T12:00:00");
 if(Number.isNaN(date.getTime()))return [];
 const weekday=(date.getDay()+6)%7+1;
 let result:DailyAvailability[]=[];
 for(const t of config.templates??[]){
  if(!t.enabled||!t.weekdays?.includes(weekday)||(t.active_from&&day<t.active_from)||(t.active_until&&day>t.active_until))continue;
  const start=minutes(t.start_time),end=minutes(t.end_time);
  if(start<0||end<=start)continue;
  result.push({key:"template:"+t.id,title:t.title||availabilityLabels[t.availability_type],start,end,kind:t.availability_type,condition:t.condition||"any",capacity:t.capacity_minutes,color:availabilityColor(t)});
 }
 for(const e of config.exceptions??[]){
  if(e.day!==day)continue;
  const start=e.start_time?minutes(e.start_time):0,end=e.end_time?minutes(e.end_time):1440;
  if(start<0||end<=start)continue;
  const condition=e.condition||"any";
  if(e.action==="lock"||e.action==="replace"){
   result=result.flatMap(r=>{
    if((condition!=="any"&&r.condition!=="any"&&r.condition!==condition)||end<=r.start||start>=r.end)return [r];
    const parts:DailyAvailability[]=[];
    if(r.start<start)parts.push({...r,key:r.key+":before:"+e.id,end:start});
    if(condition!=="any"&&r.condition==="any")parts.push({...r,key:r.key+":other:"+e.id,
      start:Math.max(start,r.start),end:Math.min(end,r.end),condition:condition==="home"?"outside":"home"});
    if(r.end>end)parts.push({...r,key:r.key+":after:"+e.id,start:end});
    return parts;
   });
  }
  if(e.action==="lock"||e.action==="replace"||e.action==="add"){
   result.push({key:"exception:"+e.id,title:e.note||(e.action==="lock"?"Khóa thời gian":availabilityLabels[e.availability_type]),
    start,end,kind:e.action==="lock"?"locked":e.availability_type,condition,capacity:e.capacity_minutes,
    color:availabilityColor({title:e.note,availability_type:e.action==="lock"?"locked":e.availability_type})});
  }
 }
 return result.sort((a,b)=>a.start-b.start||a.key.localeCompare(b.key));
}

import { availabilityClock, availabilityForDay, type AvailabilityConfig, type DailyAvailability } from "./availabilityDaily";
import type { DailyEvent, DailyEventInput } from "./api";
import type { AvailabilityType, Condition } from "./availabilityImport";

const marker="personalos:availability:v1:";
export type AvailabilityMeta={kind:AvailabilityType;condition:Condition;capacity:number|null};
export const availabilityEventPrefix=(day:string)=>"av:"+day+":";
export function availabilityMeta(details:string):AvailabilityMeta|null {
 if(!details.startsWith(marker))return null;
 try {const m=JSON.parse(details.slice(marker.length)) as AvailabilityMeta;
  return ["deep_work","flexible","passive","micro","low_focus","locked"].includes(m.kind)&&
   ["any","home","outside"].includes(m.condition)?m:null;
 } catch{return null;}
}
export async function availabilityInputs(config:AvailabilityConfig,day:string):Promise<DailyEventInput[]> {
 return Promise.all(availabilityForDay(config,day).map(async a=>{
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(a.key));
  const key=Array.from(new Uint8Array(hash)).slice(0,16).map(b=>b.toString(16).padStart(2,"0")).join("");
  return {id:availabilityEventPrefix(day)+key,day,start_time:availabilityClock(a.start),end_time:availabilityClock(a.end),
   title:a.title,color_key:a.color,details:marker+JSON.stringify({kind:a.kind,condition:a.condition,capacity:a.capacity})};
 }));
}
export function isAvailabilityEvent(e:Pick<DailyEvent,"id"|"day"|"details">):boolean {
 return e.id.startsWith(availabilityEventPrefix(e.day))&&!!availabilityMeta(e.details);
}
export function groupAvailabilityEvents(events:DailyEvent[]):DailyEvent[][] {
 const groups=new Map<string,DailyEvent[]>();
 for(const e of events){
  const m=isAvailabilityEvent(e)?availabilityMeta(e.details):null;
  const key=m&&m.condition!=="any"?e.day+":"+e.start_time+":"+e.end_time:e.id;
  groups.set(key,[...(groups.get(key)??[]),e]);
 }
 return [...groups.values()].flatMap(group=>{
  const conditions=new Set(group.map(e=>availabilityMeta(e.details)?.condition));
  return group.length>1&&conditions.has("home")&&conditions.has("outside")?[group]:group.map(e=>[e]);
 });
}
export function availabilityOptionLabel(a:DailyAvailability|AvailabilityMeta):string {
 return a.condition==="outside"||a.kind==="passive"?"Passive (Ở ngoài)":
  a.condition==="home"?"Active (Ở nhà)":a.kind;
}

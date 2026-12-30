import { test } from "node:test";
import assert from "node:assert/strict";
import { availabilityInputs, availabilityMeta, groupAvailabilityEvents, isAvailabilityEvent, schedulerSlotChoices } from "../src/availabilityEvents";
import type { DailyEvent } from "../src/api";
import type { Template } from "../src/availabilityImport";

const template:Template={id:"home",title:"Chơi ở nhà",start_time:"09:00",end_time:"10:30",weekdays:[1],
 availability_type:"micro",capacity_minutes:60,allowed_task_types:["active"],condition:"home",enabled:true,active_from:"",active_until:"",sort_order:0};
const day="2026-12-28";
const config={templates:[template,{...template,id:"outside",title:"Ra ngoài",condition:"outside" as const,availability_type:"passive" as const},
 {...template,id:"night",title:"Theo dõi mint NFT tiếp",start_time:"00:00",end_time:"00:30",condition:"any" as const}],exceptions:[]};
test("import has stable IDs, metadata and latest source values",async()=>{
 const first=await availabilityInputs(config,day);
 const second=await availabilityInputs({...config,templates:config.templates.map(t=>t.id==="home"?{...t,title:"Chơi cùng bé"}:t)},day);
 assert.equal(first.length,3);
 assert.equal(first.find(x=>x.title==="Chơi ở nhà")?.id,second.find(x=>x.title==="Chơi cùng bé")?.id);
 assert.ok(first.every(x=>x.id!.length<=64));
 assert.equal(availabilityMeta(first.find(x=>x.title==="Chơi ở nhà")!.details!)?.capacity,60);
});
test("conditional cards share a selector while unrelated cards remain separate",async()=>{
 const events=(await availabilityInputs(config,day)).map(x=>({...x,id:x.id!,details:x.details!,color_key:x.color_key!,project_task_id:null,done:false}) as DailyEvent);
 assert.ok(events.every(isAvailabilityEvent));
 assert.deepEqual(groupAvailabilityEvents(events).map(g=>g.length).sort(),[1,2]);
 assert.equal(groupAvailabilityEvents([...events,{...events[0],id:"manual",details:"notes"}]).length,3);
});
test("midnight and unrecognized metadata are handled safely",async()=>{
 const rows=await availabilityInputs({...config,templates:[{...template,start_time:"21:00",end_time:"24:00"}]},day);
 assert.equal(rows[0].end_time,"24:00");
 assert.equal(availabilityMeta("ordinary notes"),null);
});
test("legacy availability metadata is displayed as Micro",()=>{
 assert.equal(availabilityMeta('personalos:availability:v1:{"kind":"low_focus","condition":"home","capacity":60}')?.kind,"micro");
});
test("preview uses the chosen context per slot ahead of the global default",async()=>{
 const events=(await availabilityInputs(config,day)).map(x=>({...x,id:x.id!,details:x.details!,color_key:x.color_key!,project_task_id:null,done:false}) as DailyEvent);
 const outside=events.find(e=>availabilityMeta(e.details)?.condition==="outside")!;
 assert.deepEqual(schedulerSlotChoices(events,()=>outside.id,"home"),[{start_time:"09:00",end_time:"10:30",context:"outside"}]);
 assert.deepEqual(schedulerSlotChoices(events,()=>null,""),[{start_time:"09:00",end_time:"10:30",context:"home"}]);
 assert.deepEqual(schedulerSlotChoices(events,()=>null,"outside"),[{start_time:"09:00",end_time:"10:30",context:"outside"}]);
});

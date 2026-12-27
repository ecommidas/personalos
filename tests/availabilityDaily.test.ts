import { test } from "node:test";
import assert from "node:assert/strict";
import { availabilityForDay, availabilityClock, type AvailabilityConfig } from "../src/availabilityDaily";
import type { Template } from "../src/availabilityImport";
import { availabilityColor } from "../src/availabilityImport";

const template:Template={id:"weekly",title:"Focus",start_time:"14:00",end_time:"16:00",weekdays:[1],
 availability_type:"deep_work",capacity_minutes:null,allowed_task_types:["proactive","preactive"],condition:"any",
 enabled:true,active_from:"2026-01-01",active_until:"",sort_order:0};
test("existing templates get category colors and explicit choices survive projection",()=>{
 assert.equal(availabilityColor({...template,title:"Chăm bé"}),"yellow");
 assert.equal(availabilityColor({...template,title:"Nghe tiếng Anh",availability_type:"passive"}),"blue");
 assert.equal(availabilityColor({...template,title:"Nấu cơm",availability_type:"locked"}),"green");
 const rows=availabilityForDay({templates:[{...template,color_key:"white"}],exceptions:[]},"2026-12-28");
 assert.equal(rows[0].color,"white");
});
test("daily selects enabled weekday and effective dates without writing records",()=>{
 const config:AvailabilityConfig={templates:[template,{...template,id:"off",enabled:false}],exceptions:[]};
 const original=JSON.stringify(config);
 assert.equal(availabilityForDay(config,"2026-12-28").length,1);
 assert.equal(availabilityForDay(config,"2026-12-29").length,0);
 assert.equal(availabilityForDay(config,"2025-12-29").length,0);
 assert.equal(JSON.stringify(config),original);
});
test("a day-specific lock splits the weekly window and preserves midnight",()=>{
 const config:AvailabilityConfig={templates:[template,{...template,id:"night",start_time:"21:00",end_time:"24:00"}],
 exceptions:[{id:"lock",day:"2026-12-28",action:"lock",start_time:"15:00",end_time:"15:30",
 availability_type:"locked",condition:"any",capacity_minutes:null,note:"Busy"}]};
 const rows=availabilityForDay(config,"2026-12-28");
 assert.deepEqual(rows.map(r=>[r.start,r.end]),[[840,900],[900,930],[930,960],[1260,1440]]);
 assert.equal(availabilityClock(rows[3].end),"24:00");
});
test("a conditional exception preserves the other context",()=>{
 const config:AvailabilityConfig={templates:[template],exceptions:[{id:"home",day:"2026-12-28",
 action:"lock",start_time:"15:00",end_time:"15:30",availability_type:"locked",condition:"home",capacity_minutes:null,note:"Busy"}]};
 const rows=availabilityForDay(config,"2026-12-28");
 assert.ok(rows.some(r=>r.start===900&&r.end===930&&r.kind==="deep_work"&&r.condition==="outside"));
 assert.ok(rows.some(r=>r.start===900&&r.end===930&&r.kind==="locked"&&r.condition==="home"));
});

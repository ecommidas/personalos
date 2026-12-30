import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseAvailability, dailyAvailabilitySample, templatesConflict, normalizeAllowedTaskTypes } from "../src/availabilityImport";

if (!globalThis.crypto) Object.defineProperty(globalThis,"crypto",{value:webcrypto});
test("daily sample imports without conflicts and preserves midnight and contexts",()=>{
 const {rows,errors}=parseAvailability(dailyAvailabilitySample);
 assert.deepEqual(errors,[]);
 assert.equal(rows.length,16);
 assert.equal(rows.find(r=>r.start_time==="21:00")?.end_time,"24:00");
 const home=rows.find(r=>r.condition==="home")!,outside=rows.find(r=>r.condition==="outside")!;
 assert.equal(templatesConflict(home,outside),false);
 assert.equal(home.capacity_minutes,60);
 assert.deepEqual(home.allowed_task_types,["active"]);
 assert.deepEqual(rows.find(r=>r.availability_type==="deep_work")?.allowed_task_types,["proactive","preactive"]);
});
test("legacy focus permissions convert to the matching work categories",()=>{
 assert.deepEqual(normalizeAllowedTaskTypes(["deep_work","micro"]),["proactive","preactive","active"]);
 assert.deepEqual(normalizeAllowedTaskTypes(["flexible"]),["reactive"]);
});
test("CSV handles quoted names and validates rows",()=>{
 const r=parseAvailability('time,title,type,capacity,context,days\n07:00-08:00,"Study, English",deep_work,-,any,1 2');
 assert.deepEqual(r.errors,[]);
 assert.equal(r.rows[0].title,"Study, English");
 assert.deepEqual(r.rows[0].weekdays,[1,2]);
 assert.equal(parseAvailability("09:00-08:00 | Invalid | flexible | - | any | all").errors.length,1);
 assert.equal(parseAvailability("09:00-10:00 | A | flexible | 90 | any | all").errors.length,1);
 assert.equal(parseAvailability("09:00-10:00 | A | flexible | - | any | all\n09:30-10:30 | B | flexible | - | any | all").errors.length,1);
 assert.equal(parseAvailability("09:00-10:00 | Old flexible | flexible | - | any | all").rows[0].availability_type,"micro");
 assert.equal(parseAvailability("09:00-10:00 | Old low focus | low_focus | - | any | all").rows[0].availability_type,"micro");
});
test("distributed TXT and CSV contain the same schedule",()=>{
 const dir=fileURLToPath(new URL("../docs/",import.meta.url));
 const txt=parseAvailability(readFileSync(resolve(dir,"DAILY_AVAILABILITY_SAMPLE.txt"),"utf8"));
 const csv=parseAvailability(readFileSync(resolve(dir,"DAILY_AVAILABILITY_SAMPLE.csv"),"utf8"));
 assert.deepEqual(txt.errors,[]); assert.deepEqual(csv.errors,[]);
 const withoutIds=(rows:typeof txt.rows)=>rows.map(({id,...rest})=>rest);
 assert.deepEqual(withoutIds(txt.rows).map(({sort_order,...r})=>r),withoutIds(csv.rows).map(({sort_order,...r})=>r));
});

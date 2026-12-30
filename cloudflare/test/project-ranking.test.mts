import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Store, type KV } from "../web/src/store.ts";

const memory = (): KV => {
  const values = new Map<string,string>();
  return { get:key=>values.get(key)??null, set:(key,value)=>{values.set(key,value);}, remove:key=>{values.delete(key);} };
};

test("Project list includes empty saved projects and sorts by rank", () => {
  const store = new Store("", "", memory());
  store.createTask({title:"task A",section:"Alpha"});
  store.createTask({title:"task B",section:"Beta"});
  store.setProjectRank("Beta",2);
  store.setProjectRank("Alpha",4);
  store.setProjectRank("Empty",1);
  assert.deepEqual(store.rankedSections(),["Empty","Beta","Alpha"]);
});

test("Project task order can move by drag target or accessible controls, within one Project", () => {
  const store = new Store("", "", memory());
  const first=store.createTask({title:"first",section:"Books",sort_order:10});
  const second=store.createTask({title:"second",section:"Books",sort_order:20});
  const third=store.createTask({title:"third",section:"Books",sort_order:30});
  const other=store.createTask({title:"other project",section:"AI",sort_order:10});
  store.reorderProjectTask(third,first);
  assert.deepEqual(store.tasks().filter(t=>t.section==="Books").map(t=>t.id),[third,first,second]);
  store.reorderProjectTask(other,first);
  assert.equal(store.task(other)?.section,"AI");
  store.moveProjectTask(second,-1);
  assert.deepEqual(store.tasks().filter(t=>t.section==="Books").map(t=>t.id),[third,second,first]);
});

test("Recurring task keeps the day open until all Daily sessions finish, then carries the session forward", () => {
  const store = new Store("", "", memory());
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0,10);
  const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0,10);
  const task = store.createTask({title:"Read",section:"Books",start_date:day,due_date:day,recur:JSON.stringify({freq:"daily",interval:1}),work_category:"proactive"});
  const first = store.createManualScheduleSession(task,day,"09:00","09:30","08:45");
  const second = store.createManualScheduleSession(task,day,"10:00","10:30","09:45");
  assert.equal(first,null);
  assert.equal(second,null);
  const sessions = store.scheduleSessionsForDay(day);
  store.setScheduleSessionDone(sessions[0].id,true);
  assert.equal(store.task(task)?.done,false);
  store.setScheduleSessionDone(sessions[1].id,true);
  assert.equal(store.task(task)?.done,true);
  const next = store.tasks().find(t=>t.series_id===task&&!t.done);
  assert.ok(next);
  const nextSession = store.scheduleSessionsForDay(nextDay).find(s=>s.allocations.some(a=>a.task_id===next.id));
  assert.equal(nextSession?.start_time,"10:00");
  assert.equal(nextSession?.end_time,"10:30");
  assert.equal(nextSession?.reminder_time,"09:45");
});

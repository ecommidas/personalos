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
  assert.deepEqual(store.tasks().filter(t=>t.section==="Books").map(t=>t.id),[second,third,first]);
});

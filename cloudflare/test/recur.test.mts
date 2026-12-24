// Kiểm tra luật lặp bằng bộ ca thử dùng chung với Rust: npx tsx test/recur.test.mts
import { readFileSync } from "node:fs";
import { nextOnOrAfter, parseRule } from "../web/src/recur.ts";

const doc = JSON.parse(readFileSync(new URL("../../docs/recurrence-cases.json", import.meta.url), "utf8")) as {
  cases: { rule: unknown; anchor: string; today: string; expect: string }[];
};
let failed = 0;
for (const c of doc.cases) {
  const rule = parseRule(JSON.stringify(c.rule));
  const got = rule ? nextOnOrAfter(rule, c.anchor, c.today) : null;
  if (got !== c.expect) { failed++; console.log("LỖI", JSON.stringify(c), "->", got); }
}
for (const bad of ['{"freq":"yearly"}', '{"freq":"daily","interval":0}', '{"freq":"weekly","days":[0]}', '{"freq":"weekly","days":[8]}', '{"freq":"monthly","dom":32}', "không phải json", ""]) {
  if (parseRule(bad) !== null) { failed++; console.log("LỖI luật sai vẫn được chấp nhận:", bad); }
}
if (parseRule('{"freq":"daily"}') === null) { failed++; console.log("LỖI luật tối giản bị từ chối"); }
console.log(failed === 0 ? `OK ${doc.cases.length} ca thử luật lặp` : `${failed} ca lỗi`);
process.exit(failed === 0 ? 0 : 1);

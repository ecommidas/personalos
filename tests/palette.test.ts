import test from "node:test";
import assert from "node:assert/strict";
import { defaultPalette, normalizePalette, rankColor } from "../shared/palette";

test("palette defaults and invalid values", () => {
  const p = normalizePalette({ colors: { proactive: "#123456", accent: "bad" }, cardStyle: "tint", tint: 99 });
  assert.equal(p.colors.proactive, "#123456");
  assert.equal(p.colors.accent, defaultPalette().colors.accent);
  assert.equal(p.cardStyle, "tint");
  assert.equal(p.tint, 35);
  assert.equal(normalizePalette(null).cardStyle, "border");
});

test("project rank color boundaries", () => {
  const c = defaultPalette().colors;
  assert.deepEqual([1,2,3,5,6,7,8,10].map(rankColor), [c.rankRed,c.rankRed,c.rankOrange,c.rankOrange,c.rankYellow,c.rankYellow,c.rankGreen,c.rankGreen]);
});

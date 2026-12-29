import assert from "node:assert/strict";
import { test } from "node:test";

import { buildRarity, checkHost, checkNext, errorLine, MIN_GOLFERS, rarityQuery, sameContent, skippedBadgeIds } from "./fairway-badge-rarity.mjs";

const now = new Date("2026-10-05T03:17:00Z");

test("no percentages below the minimum number of golfers", () => {
  const r = buildRarity(MIN_GOLFERS - 1, { range_days_1: 80 }, now);
  assert.equal(r.ready, false);
  assert.deepEqual(r.pct, {});
});

test("rounded percentages from the minimum up, capped at 100", () => {
  const r = buildRarity(200, { range_days_1: 150, hat_trick: 7, weird: 900 }, now);
  assert.equal(r.ready, true);
  assert.deepEqual(r.pct, { hat_trick: 4, range_days_1: 75, weird: 100 });
});

test("ignores ids that aren't badge ids", () => {
  const r = buildRarity(100, { "<script>": 5, ok_id: 1 }, now);
  assert.deepEqual(r.pct, { ok_id: 1 });
});

test("ignores made-up badge names when a list of real badges is given", () => {
  const r = buildRarity(100, { hat_trick: 5, invented_badge: 9 }, now, new Set(["hat_trick"]));
  assert.deepEqual(r.pct, { hat_trick: 5 });
});

test("badge names missing from the list are reported, bad names and listed ones are not", () => {
  const ids = new Set(["hat_trick"]);
  assert.deepEqual(skippedBadgeIds({ hat_trick: 5, new_badge: 2, "<x>": 1 }, ids), ["new_badge"]);
});

test("only the date changing is not a change", () => {
  const a = buildRarity(150, { a: 3 }, now);
  const b = buildRarity(150, { a: 3 }, new Date("2026-10-12T03:17:00Z"));
  assert.equal(sameContent(a, b), true);
  assert.equal(sameContent(a, buildRarity(150, { a: 4 }, now)), false);
  assert.equal(sameContent(null, a), false);
});

test("percentages are whole numbers", () => {
  const r = buildRarity(1000, { a: 4, b: 126, c: 1 }, now);
  assert.deepEqual(r.pct, { a: 0, b: 13, c: 0 });
});

test("a ready file is never replaced by an empty or not-ready one", () => {
  const prev = buildRarity(150, { a: 30 }, now);
  assert.throws(() => checkNext(prev, buildRarity(5, { a: 1 }, now)));
  assert.throws(() => checkNext(prev, buildRarity(150, {}, now)));
  assert.doesNotThrow(() => checkNext(prev, buildRarity(150, { a: 31 }, now)));
  assert.doesNotThrow(() => checkNext(null, buildRarity(5, {}, now)));
});

test("only PostHog's own addresses get the key", () => {
  assert.equal(checkHost("https://us.posthog.com"), "https://us.posthog.com");
  assert.equal(checkHost("https://eu.posthog.com/"), "https://eu.posthog.com");
  assert.throws(() => checkHost("https://example.com"));
  assert.throws(() => checkHost("https://us.posthog.com.example.com"));
});

test("the badge query asks for more than the default 100 rows", () => {
  assert.match(rarityQuery("x = 1", "SELECT 1"), /LIMIT 1000/);
});

test("error lines carry the status code only", () => {
  assert.equal(errorLine(403), "PostHog answered 403");
});

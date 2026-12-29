// Weekly: how many Fairway golfers have each badge, published as rounded percentages only
// (never user counts) to fairway/badge-rarity.json, which the app reads.
// "Golfers" = installs of the App Store app (bundle tokyo.mksp.fairway) seen in PostHog in the
// last 90 days. Expo Go, Fairway β and the web version are left out: the web makes a new id on
// every visit, which would inflate the count. Percentages switch on ("ready")
// once there are MIN_GOLFERS of them; the week that first happens, the workflow opens an issue.
//
// Env: POSTHOG_PERSONAL_API_KEY (secret, needs query:read), POSTHOG_HOST (default
// https://us.posthog.com; only PostHog's own us/eu addresses are accepted), POSTHOG_PROJECT_ID
// (default @current). Without the key the job fails (red), so a stopped job is noticed.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const MIN_GOLFERS = 100;
export const WINDOW_DAYS = 90;
export const APP_BUNDLE = "tokyo.mksp.fairway";
const OUT = new URL("../../fairway/badge-rarity.json", import.meta.url);
// The real badges (from the app's catalog); other names in analytics are ignored. Add new badges here.
const IDS = new Set(JSON.parse(readFileSync(new URL("./fairway-badge-ids.json", import.meta.url), "utf8")));
const HOSTS = ["https://us.posthog.com", "https://eu.posthog.com"];

// The key is only ever sent to PostHog's own addresses.
export function checkHost(host) {
  const h = String(host).replace(/\/$/, "");
  if (!HOSTS.includes(h)) throw new Error("POSTHOG_HOST must be https://us.posthog.com or https://eu.posthog.com");
  return h;
}

// PostHog cuts a query with no LIMIT at 100 rows; ask for up to 1000.
export function rarityQuery(app, active) {
  return `SELECT properties.id, count(DISTINCT distinct_id) FROM events WHERE event = 'badge_earned' AND ${app} AND distinct_id IN (${active}) GROUP BY properties.id LIMIT 1000`;
}

// Never replace a good (ready) file with an empty or not-ready one: fail the job instead.
export function checkNext(prev, next) {
  if (prev?.ready && (!next.ready || Object.keys(next.pct).length === 0)) {
    throw new Error("New numbers are empty or not ready; keeping the published file");
  }
}

// Only the status code goes in the public log, never the answer text.
export function errorLine(status) {
  return `PostHog answered ${status}`;
}

// counts: { badgeId: installs that earned it (and were active in the window) }.
export function buildRarity(golfers, counts, now, ids = null) {
  const ready = golfers >= MIN_GOLFERS;
  const pct = {};
  if (ready) {
    for (const id of Object.keys(counts).sort()) {
      if (typeof id !== "string" || !/^[a-z0-9_]{1,40}$/.test(id)) continue;
      if (ids && !ids.has(id)) continue;
      // Whole percentages only: a decimal would let outsiders work back to the number of golfers.
      pct[id] = Math.min(100, Math.round((counts[id] / golfers) * 100));
    }
  }
  return { version: 1, updatedAt: now.toISOString(), ready, pct };
}

// Well-formed badge names that are not in the list: a badge added to the app but not to
// fairway-badge-ids.json would otherwise be dropped with no sign. Names only, never counts.
export function skippedBadgeIds(counts, ids) {
  return Object.keys(counts).filter((id) => /^[a-z0-9_]{1,40}$/.test(id) && ids && !ids.has(id)).sort();
}

// Same content apart from the date: nothing to publish.
export function sameContent(a, b) {
  return !!a && !!b && a.ready === b.ready && JSON.stringify(a.pct) === JSON.stringify(b.pct);
}

async function hogql(host, project, key, query) {
  const res = await fetch(`${host}/api/projects/${project}/query/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: { kind: "HogQLQuery", query } }),
  });
  if (!res.ok) throw new Error(errorLine(res.status));
  try {
    return (await res.json()).results;
  } catch {
    throw new Error(`PostHog answered ${res.status} but not with data`);
  }
}

async function main() {
  const key = process.env.POSTHOG_PERSONAL_API_KEY;
  if (!key) {
    throw new Error("POSTHOG_PERSONAL_API_KEY is not set");
  }
  const host = checkHost(process.env.POSTHOG_HOST || "https://us.posthog.com");
  const project = process.env.POSTHOG_PROJECT_ID || "@current";
  const app = `properties.$app_namespace = '${APP_BUNDLE}'`;
  const recent = `timestamp > now() - INTERVAL ${WINDOW_DAYS} DAY AND ${app}`;
  const active = `SELECT DISTINCT distinct_id FROM events WHERE ${recent}`;
  const [[golfers]] = await hogql(host, project, key, `SELECT count(DISTINCT distinct_id) FROM events WHERE ${recent}`);
  if (!Number.isFinite(Number(golfers))) throw new Error("PostHog sent no golfer count");
  const rows = await hogql(host, project, key, rarityQuery(app, active));
  const counts = Object.fromEntries(rows.filter(([id]) => id).map(([id, n]) => [String(id), Number(n)]));
  const next = buildRarity(Number(golfers), counts, new Date(), IDS);
  const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
  checkNext(prev, next);
  // This repo is public, and so are its Actions logs: never print the number of golfers.
  const skipped = skippedBadgeIds(counts, IDS);
  if (skipped.length) console.log(`Skipped ${skipped.length} badge name(s) not in fairway-badge-ids.json: ${skipped.slice(0, 20).join(", ")}`);
  console.log(`Ready: ${next.ready}; badges with a %: ${Object.keys(next.pct).length}`);
  if (sameContent(prev, next)) return console.log("No change.");
  writeFileSync(OUT, JSON.stringify(next, null, 2) + "\n");
  if (next.ready && !prev?.ready && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "crossed=true\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

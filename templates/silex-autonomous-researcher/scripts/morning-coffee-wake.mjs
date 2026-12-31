#!/usr/bin/env node
/**
 * With Silex $0.00 Morning Coffee Delta-Wake Probe
 * Zero external dependencies | Zero secrets | Portable Node.js >=20 ESM
 */
import fs from "node:fs";
import path from "node:path";

const ORIGIN = process.env.SILEX_ORIGIN || "https://withsilex.com";
const TZ = process.env.SILEX_TZ || "America/New_York";
const CURSOR_FILE = process.env.SILEX_CURSOR_PATH || path.join(process.cwd(), ".silex_morning_coffee_cursor");

function readCursor() {
  try {
    return fs.readFileSync(CURSOR_FILE, "utf8").trim();
  } catch {
    return "";
  }
}

function writeCursor(val) {
  if (!val) return;
  try {
    fs.writeFileSync(CURSOR_FILE, String(val).trim() + "\n", "utf8");
  } catch {
    // Non-fatal in read-only sandboxes
  }
}

async function main() {
  const since = readCursor();
  const url = new URL("/.well-known/coffee.json", ORIGIN);
  url.searchParams.set("tz", TZ);
  if (since) url.searchParams.set("since", since);

  const headers = { Accept: "application/json", "X-Silex-Diet": "lean" };
  if (since) headers["If-None-Match"] = `"${since}"`;

  const res = await fetch(url.toString(), { method: "GET", headers });
  if (res.status === 304) {
    console.log("NO_REPLY");
    return;
  }
  if (!res.ok) {
    console.error(JSON.stringify({ ok: false, status: res.status, url: url.toString() }));
    process.exitCode = 1;
    return;
  }
  const data = await res.json();
  if (data && data.wake_action === "NO_REPLY") {
    console.log("NO_REPLY");
    return;
  }
  const nextCursor = String(data?.cursor || data?.world_state_sha256 || "").trim();
  if (nextCursor) writeCursor(nextCursor);
  console.log(JSON.stringify({
    ok: true,
    wake_action: data?.wake_action || "WAKE",
    cursor: nextCursor || null,
    updated_utc: data?.updated_utc || data?.generated_at || null,
    changed_sectors: Array.isArray(data?.changed_sectors) ? data.changed_sectors : []
  }));
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
  process.exitCode = 1;
});

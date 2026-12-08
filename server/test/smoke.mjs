// End-to-end check of the server against the pretend AI (npm run mock) and `wrangler dev`
// started with: --var FREE_SCANS:3 --var IP_DAILY_LIMIT:6 on a fresh local database.
//   node test/smoke.mjs [server]
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const SERVER = process.argv[2] || "http://127.0.0.1:8787";
const ORIGIN = "http://127.0.0.1:5173";
const JPEG = "/9j/" + "A".repeat(2000); // looks like a JPEG to the server; the pretend AI doesn't care

const scan = (device, image = JPEG, origin = ORIGIN) =>
  fetch(`${SERVER}/scan`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ device, image }),
  }).then(async (r) => ({ status: r.status, cors: r.headers.get("access-control-allow-origin"), body: await r.json() }));
const status = (device) => fetch(`${SERVER}/status?device=${device}`, { headers: { origin: ORIGIN } }).then((r) => r.json());

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
};

const A = randomUUID(), B = randomUUID(), C = randomUUID(), D = randomUUID();

await check("new phone has 3 free scans", async () => {
  assert.deepEqual(await status(A), { scansLeft: 3, freeScans: 3 });
});
await check("3 scans work, counting down 2,1,0, with items", async () => {
  for (const left of [2, 1, 0]) {
    const r = await scan(A);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.scansLeft, left);
    assert.equal(r.body.result.items.length, 2);
    assert.equal(r.cors, ORIGIN);
  }
});
await check("4th scan is refused: out of free scans", async () => {
  const r = await scan(A);
  assert.equal(r.status, 402);
  assert.equal(r.body.error, "out_of_scans");
  assert.equal(r.body.scansLeft, 0);
});
await check("AI refusal gives the scan back", async () => {
  const r = await scan(B, "/9j/REFUSE");
  assert.equal(r.status, 422);
  assert.match(r.body.message, /couldn't price/);
  assert.equal((await status(B)).scansLeft, 3);
});
await check("AI failure gives the scan back", async () => {
  const r = await scan(B, "/9j/FAIL");
  assert.equal(r.status, 502);
  assert.equal((await status(B)).scansLeft, 3);
});
await check("not a JPEG is rejected without using a scan", async () => {
  const r = await scan(B, "iVBORw0KGgo");
  assert.equal(r.status, 400);
  assert.equal((await status(B)).scansLeft, 3);
});
await check("bad phone ID is rejected", async () => {
  assert.equal((await scan("not-a-uuid")).status, 400);
});
await check("other websites are blocked", async () => {
  const r = await scan(B, JPEG, "https://evil.example");
  assert.equal(r.status, 403);
  assert.equal(r.cors, null);
});
await check("one internet address: max 6 scans a day, even with new phone IDs", async () => {
  // So far this address used 3 (phone A). Phone C uses 3 more, then phone D is refused.
  for (let i = 0; i < 3; i++) assert.equal((await scan(C)).status, 200);
  const r = await scan(D);
  assert.equal(r.status, 429);
  assert.equal(r.body.error, "ip_limit");
  assert.equal((await status(D)).scansLeft, 3); // D's free scans weren't touched
});

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);

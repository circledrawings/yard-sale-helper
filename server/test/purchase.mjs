// Checks buying the Sale pass against the pretend Google (npm run mock:google) and the pretend AI
// (npm run mock), with `wrangler dev` started with: --var FREE_SCANS:3 --var IP_DAILY_LIMIT:100
//   node test/purchase.mjs [server]
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const SERVER = process.argv[2] || "http://127.0.0.1:8787";
const GOOGLE = "http://127.0.0.1:8789";
const ORIGIN = "http://127.0.0.1:5173";
const JPEG = "/9j/" + "A".repeat(2000);
const run = Date.now().toString(36); // fresh tokens every run

const post = (path, body, origin = ORIGIN) =>
  fetch(`${SERVER}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, cors: r.headers.get("access-control-allow-origin"), body: await r.json() }));
const buy = (device, purchaseToken, productId = "sale_pass_25") => post("/purchase", { device, productId, purchaseToken });
const left = (device) => fetch(`${SERVER}/status?device=${device}`, { headers: { origin: ORIGIN } }).then((r) => r.json()).then((j) => j.scansLeft);
const google = () => fetch(`${GOOGLE}/debug`).then((r) => r.json());

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(`PASS ${name}`); } catch (e) { results.push(`FAIL ${name}: ${e.message}`); }
};

const A = randomUUID(), B = randomUUID(), C = randomUUID();
const good = `good-${run}`;

await check("buying the Sale pass adds 25 scans (3 free + 25 = 28)", async () => {
  const r = await buy(A, good);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { scansLeft: 28, added: 25 });
  assert.equal(r.cors, ORIGIN);
  assert.equal(await left(A), 28);
});
await check("the purchase is marked used up at Google, so it can be bought again", async () => {
  assert.ok((await google()).consumed.includes(good));
});
await check("sending the same purchase again adds nothing", async () => {
  const r = await buy(A, good);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { scansLeft: 28, added: 0 });
});
await check("another phone can't reuse that purchase", async () => {
  const r = await buy(B, good);
  assert.equal(r.body.added, 0);
  assert.equal(await left(B), 3);
});
await check("bought scans are used after the free ones", async () => {
  for (const want of [27, 26, 25, 24]) {
    const r = await post("/scan", { device: A, image: JPEG });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.scansLeft, want);
  }
});
await check("bought scans carry on past 0 free scans, then run out", async () => {
  await buy(C, `good-${run}-c`);
  for (let i = 0; i < 28; i++) assert.equal((await post("/scan", { device: C, image: JPEG })).status, 200, `scan ${i + 1}`);
  const r = await post("/scan", { device: C, image: JPEG });
  assert.equal(r.status, 402);
  assert.equal(r.body.error, "out_of_scans");
});
await check("payment still processing: nothing added yet", async () => {
  const r = await buy(B, `pending-${run}`);
  assert.equal(r.status, 202);
  assert.equal(r.body.error, "pending");
  assert.equal(await left(B), 3);
});
await check("cancelled purchase: refused", async () => {
  const r = await buy(B, `cancel-${run}`);
  assert.equal(r.status, 402);
  assert.equal(await left(B), 3);
});
await check("made-up purchase: refused", async () => {
  const r = await buy(B, `fake-${run}`);
  assert.equal(r.status, 402);
  assert.equal(await left(B), 3);
});
await check("purchase already used up somewhere else: refused", async () => {
  const r = await buy(B, `used-${run}`);
  assert.equal(r.status, 402);
  assert.equal(await left(B), 3);
});
await check("Google having trouble: nothing added, try later", async () => {
  const r = await buy(B, `down-${run}`);
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "play");
  assert.equal(await left(B), 3);
});
await check("unknown product or bad phone ID: refused", async () => {
  assert.equal((await buy(B, `good-${run}-x`, "free_stuff")).status, 400);
  assert.equal((await buy("not-a-uuid", `good-${run}-y`)).status, 400);
});
await check("other websites can't send purchases", async () => {
  const r = await post("/purchase", { device: B, productId: "sale_pass_25", purchaseToken: `good-${run}-z` }, "https://evil.example");
  assert.equal(r.status, 403);
});
await check("signed in to Google with a correctly signed service-account pass", async () => {
  assert.ok((await google()).signIns >= 1);
});

console.log(results.join("\n"));
process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);

// Yard Sale Helper server (a Cloudflare Worker).
//
// The app sends a photo here; this asks Claude to price it using YOUR API key (stored as a
// Cloudflare secret, never in the app) and sends the prices back.
//
// It also keeps the bill under control:
//   - each phone gets FREE_SCANS free scans (later: plus any it has paid for),
//   - each internet address gets at most IP_DAILY_LIMIT scans a day,
//   - the whole app does at most DAILY_BUDGET_SCANS scans a day.
//
// Photos are never stored. The database only holds a random ID per phone, scan counts,
// and a scrambled (hashed) form of internet addresses for the daily limit.
//
//   POST /scan      {device, image}                    → {result, scansLeft}
//   GET  /status?device=…                              → {scansLeft, freeScans}
//   POST /purchase  {device, productId, purchaseToken} → {scansLeft, added}
//        (a Google Play purchase: checked with Google, then the scans are added once)

import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_MODEL, scanRequest, readScanResponse } from "../../pricing.js";
import { checkPurchase, consumePurchase } from "./play.js";

/** What can be bought on Google Play, and how many scans each adds. Keep in step with ../../billing.js. */
const PRODUCTS = { sale_pass_25: 25 };

const DEVICE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IMAGE_CHARS = 7_000_000; // about 5 MB of JPEG, far more than the app ever sends

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return json({ error: "origin", message: "Not allowed." }, 403);

    const url = new URL(request.url);
    try {
      if (request.method === "POST" && url.pathname === "/scan") return await scan(request, env, cors);
      if (request.method === "GET" && url.pathname === "/status") return await status(url, env, cors);
      if (request.method === "POST" && url.pathname === "/purchase") return await purchase(request, env, cors);
      return json({ error: "not_found", message: "Nothing here." }, 404, cors);
    } catch (err) {
      console.error("unexpected", err?.message);
      return json({ error: "server", message: "The pricing server had a problem. Try again shortly." }, 500, cors);
    }
  },
};

/* ---------- Requests ---------- */

async function scan(request, env, cors) {
  if (env.SCANS_ENABLED === "false") {
    return json({ error: "paused", message: "AI pricing is paused right now. You can still add items by hand." }, 503, cors);
  }
  let body;
  try { body = await request.json(); } catch { body = null; }
  const device = String(body?.device || "");
  const image = String(body?.image || "");
  if (!DEVICE_RE.test(device)) return json({ error: "bad_request", message: "Bad request." }, 400, cors);
  if (!image.startsWith("/9j/") || image.length > MAX_IMAGE_CHARS) {
    return json({ error: "bad_image", message: "That photo couldn't be read. Try taking it again." }, 400, cors);
  }

  // Reserve one scan (handed back if the AI fails).
  const day = new Date().toISOString().slice(0, 10);
  const ip = await hashIp(request.headers.get("CF-Connecting-IP") || "unknown", day, env);
  const r = await reserve(env, device, ip, day);
  if (!r.ok) return json({ error: r.error, message: r.message, scansLeft: r.scansLeft }, r.status, cors);

  try {
    const client = new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}), // local tests only
    });
    const response = await client.beta.messages.create(scanRequest(image, env.MODEL || DEFAULT_MODEL));
    const result = readScanResponse(response);
    return json({ result, scansLeft: r.scansLeft }, 200, cors);
  } catch (err) {
    await refund(env, r);
    const { status, message } = aiError(err);
    return json({ error: "ai", message, scansLeft: r.scansLeft + 1 }, status, cors);
  }
}

async function status(url, env, cors) {
  const device = url.searchParams.get("device") || "";
  if (!DEVICE_RE.test(device)) return json({ error: "bad_request", message: "Bad request." }, 400, cors);
  const row = await env.DB.prepare("SELECT used, credits FROM devices WHERE id = ?").bind(device).first();
  const free = freeScans(env);
  return json({ scansLeft: scansLeft(row || { used: 0, credits: 0 }, free), freeScans: free }, 200, cors);
}

/**
 * A Google Play purchase. Safe to send the same purchase more than once (the app re-sends
 * any purchase it isn't sure arrived): each purchase adds its scans only the first time.
 */
async function purchase(request, env, cors) {
  let body;
  try { body = await request.json(); } catch { body = null; }
  const device = String(body?.device || "");
  const productId = String(body?.productId || "");
  const token = String(body?.purchaseToken || "");
  const scans = PRODUCTS[productId];
  if (!DEVICE_RE.test(device) || !scans || !token || token.length > 2000) {
    return json({ error: "bad_request", message: "Bad request." }, 400, cors);
  }
  if (!env.GOOGLE_SERVICE_ACCOUNT || !env.PLAY_PACKAGE) {
    return json({ error: "not_ready", message: "We couldn't add your scans just yet. They'll be added next time you open the app." }, 503, cors);
  }
  const db = env.DB;
  const left = async () => {
    const row = await db.prepare("SELECT used, credits FROM devices WHERE id = ?").bind(device).first();
    return scansLeft(row || { used: 0, credits: 0 }, freeScans(env));
  };

  // Already counted? Just make sure Google knows it's used up, and answer.
  const seen = await db.prepare("SELECT device FROM purchases WHERE token = ?").bind(token).first();
  if (seen) {
    await consumePurchase(env, productId, token).catch(() => {}); // fine if it already was
    return json({ scansLeft: await left(), added: 0 }, 200, cors);
  }

  let p;
  try {
    p = await checkPurchase(env, productId, token);
  } catch (err) {
    console.error("play check", err.message);
    return json({ error: "play", message: "Couldn't reach Google Play to confirm your purchase. It will be added next time you open the app." }, 502, cors);
  }
  if (p.state === "pending") {
    return json({ error: "pending", message: "Your payment is still being processed. Your scans will appear once it's done." }, 202, cors);
  }
  if (p.state !== "purchased" || p.consumed) {
    return json({ error: "invalid_purchase", message: "That purchase couldn't be confirmed." }, 402, cors);
  }

  // Count it once (the token is the key, so a repeat can't add scans twice), then add the scans.
  const now = new Date().toISOString();
  const ins = await db.prepare(
    `INSERT INTO purchases (token, device, product, scans, order_id, test, created)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(token) DO NOTHING RETURNING token`,
  ).bind(token, device, productId, scans, p.orderId, p.test ? 1 : 0, now).first();
  if (ins) {
    await db.batch([
      db.prepare("INSERT INTO devices (id, used, credits, created) VALUES (?1, 0, 0, ?2) ON CONFLICT(id) DO NOTHING").bind(device, now),
      db.prepare("UPDATE devices SET credits = credits + ?2 WHERE id = ?1").bind(device, scans),
    ]);
  }
  // Tell Google it's used up so the pack can be bought again. If this fails, the app re-sends
  // the purchase later and we try again (Google refunds purchases not confirmed within 3 days).
  await consumePurchase(env, productId, token).catch((e) => console.error("play consume", e.message));
  return json({ scansLeft: await left(), added: ins ? scans : 0 }, 200, cors);
}

/* ---------- Scan counting ---------- */

const freeScans = (env) => Number(env.FREE_SCANS ?? 3);
const scansLeft = (row, free) => Math.max(0, free - row.used) + row.credits;

/**
 * Count one scan against the app's daily budget, this internet address, and this phone.
 * Each step is a single database statement, so two scans at the same moment can't both
 * slip through.
 */
async function reserve(env, device, ip, day) {
  const db = env.DB;
  const free = freeScans(env);

  // 1) The whole app's daily budget (protects your bill if something goes wrong).
  const budget = Number(env.DAILY_BUDGET_SCANS ?? 300);
  const d = await db.prepare(
    "INSERT INTO days (day, count) VALUES (?1, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1 RETURNING count",
  ).bind(day).first();
  if (d.count > budget) {
    await db.prepare("UPDATE days SET count = count - 1 WHERE day = ?1").bind(day).run();
    return { ok: false, status: 503, error: "busy", message: "So many people are scanning today that AI pricing is paused until tomorrow. You can still add items by hand." };
  }

  // 2) This internet address today (stops one person making endless new "phones").
  const ipLimit = Number(env.IP_DAILY_LIMIT ?? 40);
  const i = await db.prepare(
    "INSERT INTO ip_days (ip, day, count) VALUES (?1, ?2, 1) ON CONFLICT(ip, day) DO UPDATE SET count = count + 1 RETURNING count",
  ).bind(ip, day).first();
  if (i.count > ipLimit) {
    await db.batch([
      db.prepare("UPDATE days SET count = count - 1 WHERE day = ?1").bind(day),
      db.prepare("UPDATE ip_days SET count = count - 1 WHERE ip = ?1 AND day = ?2").bind(ip, day),
    ]);
    return { ok: false, status: 429, error: "ip_limit", message: "That's a lot of scans for one day. Try again tomorrow." };
  }

  // 3) This phone: a free scan if any are left, otherwise a paid one.
  await db.prepare("INSERT INTO devices (id, used, credits, created) VALUES (?1, 0, 0, ?2) ON CONFLICT(id) DO NOTHING")
    .bind(device, new Date().toISOString()).run();
  const row = await db.prepare(
    `UPDATE devices
        SET used = used + 1,
            credits = CASE WHEN used >= ?2 THEN credits - 1 ELSE credits END
      WHERE id = ?1 AND (used < ?2 OR credits > 0)
      RETURNING used, credits`,
  ).bind(device, free).first();
  if (!row) {
    await db.batch([
      db.prepare("UPDATE days SET count = count - 1 WHERE day = ?1").bind(day),
      db.prepare("UPDATE ip_days SET count = count - 1 WHERE ip = ?1 AND day = ?2").bind(ip, day),
    ]);
    return { ok: false, status: 402, error: "out_of_scans", scansLeft: 0, message: "You're out of scans." };
  }
  return { ok: true, device, ip, day, paid: row.used > free, scansLeft: scansLeft(row, free) };
}

/** The AI failed: give the scan back. */
async function refund(env, r) {
  const db = env.DB;
  await db.batch([
    db.prepare("UPDATE days SET count = count - 1 WHERE day = ?1").bind(r.day),
    db.prepare("UPDATE ip_days SET count = count - 1 WHERE ip = ?1 AND day = ?2").bind(r.ip, r.day),
    db.prepare("UPDATE devices SET used = used - 1, credits = credits + ?2 WHERE id = ?1").bind(r.device, r.paid ? 1 : 0),
  ]);
}

/* ---------- Helpers ---------- */

/** Scramble the internet address so the database never holds the real one. */
async function hashIp(ip, day, env) {
  const data = new TextEncoder().encode(`${env.IP_SALT || "yard-sale"}|${day}|${ip}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function aiError(err) {
  if (err instanceof Anthropic.RateLimitError) return { status: 429, message: "Too many scans at once. Wait a minute and try again." };
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("API key problem", err.status);
    return { status: 502, message: "The pricing server isn't set up right. Try again later." };
  }
  if (err instanceof Anthropic.APIConnectionError) return { status: 502, message: "Couldn't reach the AI. Try again shortly." };
  if (err instanceof Anthropic.APIError) {
    console.error("AI error", err.status, err.message);
    return { status: 502, message: `AI service error (${err.status ?? "?"}). Try again shortly.` };
  }
  // Friendly errors from readScanResponse (refusal, too many items, garbled answer).
  return { status: 422, message: err?.message || "Something went wrong." };
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const base = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type", "Access-Control-Max-Age": "86400", Vary: "Origin" };
  if (!origin) return base; // not from a browser page (e.g. the Android app shell or a health check)
  if (!allowed.includes(origin)) return null;
  return { ...base, "Access-Control-Allow-Origin": origin };
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
}

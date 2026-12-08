// AI pricing: send one photo to Claude, get back every item it sees with a yard-sale price.
//
// Two ways to do it:
// - priceViaServer: the normal way. The Yard Sale Helper server holds the API key, counts
//   each phone's scans, and asks Claude. Nobody needs their own key.
// - priceItemsInPhoto: for the developer's own testing, with a key typed into Settings
//   (kept only on that device). Never ship a key inside the app.
import { DEFAULT_MODEL, scanRequest, readScanResponse } from "./pricing.js";
export { DEFAULT_MODEL };

// The official Anthropic SDK, loaded only when a scan with your own key happens, so the rest
// of the app still opens offline.
let Anthropic = null;
async function loadSdk() {
  if (!Anthropic) Anthropic = (await import("https://esm.sh/@anthropic-ai/sdk")).default;
  return Anthropic;
}

/**
 * @param {string} jpegDataUrl  data:image/jpeg;base64,...
 * @param {{apiKey: string, model?: string}} opts
 */
export async function priceItemsInPhoto(jpegDataUrl, { apiKey, model }) {
  if (!apiKey) throw new Error("Add your Claude API key in Settings first, or turn on Demo mode.");
  try {
    await loadSdk();
  } catch {
    throw new Error("Couldn't load the AI library. Check your internet connection.");
  }
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const data = jpegDataUrl.split(",")[1];

  let response;
  try {
    response = await client.beta.messages.create(scanRequest(data, model || DEFAULT_MODEL));
  } catch (err) {
    throw new Error(friendlyError(err));
  }
  return normalize(readScanResponse(response));
}

/**
 * Price a photo through the Yard Sale Helper server (it holds the API key and counts scans).
 * Returns the same shape as priceItemsInPhoto, plus scansLeft.
 */
export async function priceViaServer(jpegDataUrl, { server, device }) {
  let res;
  try {
    res = await fetch(`${server}/scan`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device, image: jpegDataUrl.split(",")[1] }),
    });
  } catch {
    throw new Error("No internet connection. You can still add items by hand.");
  }
  let body = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const err = new Error(body.message || `The pricing server had a problem (${res.status}). Try again shortly.`);
    err.code = body.error || "server";
    err.scansLeft = body.scansLeft;
    throw err;
  }
  return { ...normalize(body.result || {}), scansLeft: body.scansLeft };
}

/** How many scans this device has left on the server. */
export async function serverStatus({ server, device }) {
  const res = await fetch(`${server}/status?device=${encodeURIComponent(device)}`);
  if (!res.ok) throw new Error("status failed");
  return res.json();
}

function friendlyError(err) {
  if (!Anthropic) return err?.message || "Something went wrong.";
  if (err instanceof Anthropic.AuthenticationError) return "That API key didn't work. Check it in Settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use that model.";
  if (err instanceof Anthropic.RateLimitError) return "Too many scans at once. Wait a minute and try again.";
  if (err instanceof Anthropic.BadRequestError) return `The AI rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "No internet connection. You can still add items by hand.";
  if (err instanceof Anthropic.APIError) return `AI service error (${err.status ?? "?"}). Try again shortly.`;
  return err?.message || "Something went wrong.";
}

function normalize(result) {
  const items = Array.isArray(result.items) ? result.items : [];
  return {
    photoQuality: result.photo_quality || "good",
    missedHint: result.missed_hint || "",
    items: items.map((it) => ({
      name: shorten(String(it.name || "Item"), 80),
      search: shorten(String(it.search || it.name || ""), 80),
      category: it.category || "",
      quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
      price: roundPrice(it.price),
      low: roundPrice(it.price_low),
      high: roundPrice(it.price_high),
      confidence: it.confidence || "medium",
      maybeValuable: !!it.maybe_valuable,
      note: it.note || "",
      where: it.where || "",
      box: it.box || null,
    })),
  };
}

function shorten(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : cut.length).replace(/[,(\s]+$/, "") + "…";
}

export function roundPrice(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n < 1) return Math.round(n * 4) / 4; // quarters
  if (n < 20) return Math.round(n);
  return Math.round(n / 5) * 5;
}

/** Fake results so the whole app can be tried without an API key. */
export async function demoPriceItems() {
  await new Promise((r) => setTimeout(r, 1200));
  return {
    photoQuality: "good",
    missedHint: "Something in the back right corner is hidden behind the box. Try a close-up of it.",
    items: [
      { name: "Table lamp with fabric shade", search: "table lamp fabric shade", category: "Home", quantity: 1, price: 5, low: 3, high: 8, confidence: "high", maybeValuable: false, note: "", where: "left side", box: { x: 0.05, y: 0.1, w: 0.25, h: 0.5 } },
      { name: "Paperback books", search: "paperback books lot", category: "Books", quantity: 12, price: 1, low: 0.5, high: 1, confidence: "high", maybeValuable: false, note: "", where: "middle, stacked", box: { x: 0.35, y: 0.45, w: 0.25, h: 0.3 } },
      { name: "Toy dump truck", search: "Tonka toy dump truck", category: "Toys", quantity: 1, price: 2, low: 1, high: 3, confidence: "medium", maybeValuable: false, note: "", where: "front center", box: { x: 0.4, y: 0.75, w: 0.2, h: 0.2 } },
      { name: "Blue glass vase", search: "vintage blue art glass vase", category: "Decor", quantity: 1, price: 4, low: 2, high: 6, confidence: "medium", maybeValuable: true, note: "Could be vintage art glass. Look for a signature or label on the bottom before selling cheap.", where: "right side", box: { x: 0.7, y: 0.2, w: 0.15, h: 0.4 } },
      { name: "Unclear item (maybe a kitchen gadget)", search: "kitchen gadget", category: "Kitchen", quantity: 1, price: 2, low: 1, high: 3, confidence: "low", maybeValuable: false, note: "Partly hidden.", where: "back right", box: { x: 0.85, y: 0.05, w: 0.12, h: 0.2 } },
    ],
  };
}

// AI pricing: send one photo to Claude, get back every item it sees with a yard-sale price.
//
// PROTOTYPE NOTE: this calls the Claude API straight from the browser with a key the
// user types into Settings (kept only on this device). That's fine for testing on your
// own phone, but a published app must NOT ship a key — put a small server in between
// that holds the key and forwards the photo.

// The official Anthropic SDK, loaded only when a scan actually happens, so the rest of
// the app still opens offline.
let Anthropic = null;
async function loadSdk() {
  if (!Anthropic) Anthropic = (await import("https://esm.sh/@anthropic-ai/sdk")).default;
  return Anthropic;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

const SYSTEM = `You help people price items for a garage sale / yard sale.
Look at the photo and list every separate item someone could sell. Group identical
small things (e.g. "paperback books") into one entry with a quantity.

Pricing rules:
- These are YARD SALE prices, not retail or eBay prices. Used household goods usually
  sell for about 10-30% of what they cost new. Buyers expect bargains.
- Use friendly round numbers: 0.25, 0.50, 1, 2, 3, 5, 8, 10, 15, 20, 25, then multiples of 5/10.
- price is the sticker price; price_low/price_high are a sensible range.
- If something might be worth much more than a yard-sale price (antique, collectible,
  designer, vintage electronics, sterling silver, art, signed items, sealed vintage
  toys, first editions, brand-name collectible plush, etc.) set maybe_valuable=true and say
  in note what to check before selling cheap. Whenever your note tells the person to check
  for something that would make it worth more, maybe_valuable must be true.
- name: short and plain, under 60 characters (e.g. "Hardcover & paperback books", not a list of titles).
- confidence: "high" if you clearly know what it is, "medium" if fairly sure,
  "low" if blurry, partly hidden, or you are guessing.
- box: approximate location in the photo as fractions of width/height (0 to 1),
  x/y = top-left corner.
- where: a few words like "left, on top shelf" so the person can find it.
- search: 2-6 words someone would type on eBay to find this same used item. Include the
  brand and model if you can read them (e.g. "Shark cordless stick vacuum",
  "Pyrex glass mixing bowls"). No prices, colors only if they matter.
- photo_quality: judge the whole photo. missed_hint: if items are cut off, stacked, or too
  small to identify, say what to re-photograph; otherwise empty string.
Never invent items you cannot see.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items", "photo_quality", "missed_hint"],
  properties: {
    photo_quality: { type: "string", enum: ["good", "blurry", "too_dark", "too_far", "cluttered"] },
    missed_hint: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "search", "category", "quantity", "price", "price_low", "price_high", "confidence", "maybe_valuable", "note", "where", "box"],
        properties: {
          name: { type: "string" },
          search: { type: "string" },
          category: { type: "string" },
          quantity: { type: "integer" },
          price: { type: "number" },
          price_low: { type: "number" },
          price_high: { type: "number" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          maybe_valuable: { type: "boolean" },
          note: { type: "string" },
          where: { type: "string" },
          box: {
            type: "object",
            additionalProperties: false,
            required: ["x", "y", "w", "h"],
            properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } },
          },
        },
      },
    },
  },
};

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
    response = await client.beta.messages.create({
      model: model || DEFAULT_MODEL,
      max_tokens: 16000,
      // If the main model declines, the API retries on a fallback model in the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Rough yard-sale prices don't need deep thinking; low effort keeps scans fast and cheap.
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SCHEMA },
      },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
            { type: "text", text: "Find and price everything sellable in this photo." },
          ],
        },
      ],
    });
  } catch (err) {
    throw new Error(friendlyError(err));
  }

  if (response.stop_reason === "refusal") {
    throw new Error("The AI couldn't price this photo. Try another photo or add items by hand.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Too many items in one photo. Try photographing half the table at a time.");
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("The AI's answer came back garbled. Please try again.");
  }
  return normalize(parsed);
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

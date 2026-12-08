// The pricing rules: what we ask the AI and the shape of its answer.
// Shared by the app (ai.js, when you use your own key) and the server (server/src/index.js),
// so both always ask the same way.

export const DEFAULT_MODEL = "claude-opus-5-5";

export const SYSTEM = `You help people price items for a garage sale / yard sale.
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

export const SCHEMA = {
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

/** The request for one photo (base64 JPEG without the "data:" prefix). */
export function scanRequest(base64Jpeg, model = DEFAULT_MODEL) {
  return {
    model,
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
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64Jpeg } },
          { type: "text", text: "Find and price everything sellable in this photo." },
        ],
      },
    ],
  };
}

/** Turn the AI's reply into the raw result object, or throw an Error with a friendly message. */
export function readScanResponse(response) {
  if (response.stop_reason === "refusal") {
    throw new Error("The AI couldn't price this photo. Try another photo or add items by hand.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Too many items in one photo. Try photographing half the table at a time.");
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("The AI's answer came back garbled. Please try again.");
  }
}

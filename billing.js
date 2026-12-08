// Buying more scans with Google Play Billing.
//
// Works only inside the Android app installed from Google Play (a "Trusted Web Activity"
// with Play Billing switched on). On the website, canBuy() is false and the app says so.
// Google takes the payment; the Yard Sale Helper server checks the purchase with Google
// and adds the scans to this phone. Nothing here handles card details.

const PLAY = "https://play.google.com/billing";
export const PRODUCT = "sale_pass_25"; // the in-app product ID in Play Console (keep in step with server/src/index.js)
export const PACK_SCANS = 25;
export const FALLBACK_PRICE = "$3.99";

let service; // undefined = not looked yet, null = not available

async function playBilling() {
  if (service !== undefined) return service;
  service = null;
  try {
    if ("getDigitalGoodsService" in window && window.PaymentRequest) {
      service = (await window.getDigitalGoodsService(PLAY)) || null;
    }
  } catch { /* not in the Play app */ }
  return service;
}

/** True only inside the Google Play app. */
export async function canBuy() {
  return !!(await playBilling());
}

/** The Sale pass price as Google Play shows it in the buyer's currency, e.g. "$3.99". */
export async function packPrice() {
  try {
    const [d] = await (await playBilling()).getDetails([PRODUCT]);
    return new Intl.NumberFormat(navigator.language, { style: "currency", currency: d.price.currency }).format(d.price.value);
  } catch {
    return FALLBACK_PRICE;
  }
}

/** Ask the server to check a purchase with Google and add its scans. Safe to repeat. */
async function sendPurchase(server, device, purchaseToken) {
  let res;
  try {
    res = await fetch(`${server}/purchase`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device, productId: PRODUCT, purchaseToken }),
    });
  } catch {
    throw Object.assign(new Error("No internet. Your scans will be added next time you open the app online."), { code: "offline" });
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 200) return body; // {scansLeft, added}
  throw Object.assign(new Error(body.message || "Couldn't add your scans. They'll be added next time you open the app."), {
    code: body.error || "error",
  });
}

/**
 * Show Google Play's payment sheet for the Sale pass.
 * Returns {scansLeft, added}, or null if the buyer closed the sheet.
 */
export async function buyPack({ server, device }) {
  if (!(await playBilling())) throw new Error("Buying scans works in the Yard Sale Helper app from Google Play.");
  const request = new PaymentRequest(
    [{ supportedMethods: PLAY, data: { sku: PRODUCT } }],
    { total: { label: "Total", amount: { currency: "USD", value: "0" } } }, // Google fills in the real price
  );
  let response;
  try {
    response = await request.show();
  } catch (e) {
    if (e?.name === "AbortError") return null; // closed the payment sheet
    throw new Error("Google Play couldn't start the purchase. Try again.");
  }
  try {
    const r = await sendPurchase(server, device, response.details.purchaseToken);
    await response.complete("success");
    return r;
  } catch (e) {
    // Paid, but not added yet (pending payment, offline, …). restorePurchases() sends it again
    // on the next start; Google refunds it automatically if it's never added within 3 days.
    await response.complete(e.code === "pending" ? "success" : "fail").catch(() => {});
    throw e;
  }
}

/**
 * Send any purchase that wasn't added yet (the app closed mid-purchase, no internet, a
 * payment that was still processing…). Call when the app opens. Returns the newest
 * {scansLeft} if something was added, else null.
 */
export async function restorePurchases({ server, device }) {
  const s = await playBilling();
  if (!s) return null;
  let added = null;
  try {
    for (const p of await s.listPurchases()) {
      if (p.itemId !== PRODUCT) continue;
      try {
        const r = await sendPurchase(server, device, p.purchaseToken);
        if (r.added) added = r;
      } catch { /* try again next time */ }
    }
  } catch { /* Play not reachable */ }
  return added;
}

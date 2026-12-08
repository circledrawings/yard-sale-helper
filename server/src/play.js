// Google Play purchases: check with Google that a purchase is real, then mark it used up
// ("consumed") so the same pack can be bought again.
//
// Talks to the Google Play Developer API with a Google Cloud service account
// (secret GOOGLE_SERVICE_ACCOUNT = the account's JSON key file contents).
// GOOGLE_API_BASE can point at a pretend Google for local tests.

const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
let cached = null; // { token, exp } — Google access tokens last an hour

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** Sign in to Google as the service account (a signed "JWT" swapped for an access token). */
async function accessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp > now + 60) return cached.token;
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT);
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const header = b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64urlText(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }));
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToDer(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch(tokenUri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${b64url(sig)}`,
    }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
  const data = await res.json();
  cached = { token: data.access_token, exp: now + (data.expires_in || 3600) };
  return cached.token;
}

const productUrl = (env, productId, token) =>
  `${env.GOOGLE_API_BASE || "https://androidpublisher.googleapis.com"}/androidpublisher/v3/applications/` +
  `${encodeURIComponent(env.PLAY_PACKAGE)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

/**
 * Ask Google about a purchase.
 * Returns { state: "purchased" | "pending" | "cancelled" | "invalid", consumed, orderId, test }.
 */
export async function checkPurchase(env, productId, token) {
  const res = await fetch(productUrl(env, productId, token), {
    headers: { authorization: `Bearer ${await accessToken(env)}` },
  });
  if (res.status === 400 || res.status === 404 || res.status === 410) return { state: "invalid" };
  if (!res.ok) throw new Error(`Google purchase check failed (${res.status})`);
  const p = await res.json();
  const state = p.purchaseState === 0 ? "purchased" : p.purchaseState === 2 ? "pending" : "cancelled";
  return { state, consumed: p.consumptionState === 1, orderId: p.orderId || "", test: p.purchaseType === 0 };
}

/** Mark the purchase used up, so the customer can buy the pack again. */
export async function consumePurchase(env, productId, token) {
  const res = await fetch(`${productUrl(env, productId, token)}:consume`, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken(env)}` },
  });
  if (!res.ok) throw new Error(`Google consume failed (${res.status})`);
}

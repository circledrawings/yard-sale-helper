// A pretend Google Play for local tests: sign-in plus purchase check and "consume".
// The first run makes a test-only service account (a throwaway key) and adds it to .dev.vars.
//   npm run mock:google
//
// Purchase tokens decide the answer:
//   good-…      a real, paid purchase          pending-…   payment still processing
//   cancel-…    cancelled                      used-…      already consumed elsewhere
//   down-…      Google is having trouble (500) anything else  unknown (404)
import http from "node:http";
import fs from "node:fs";
import { generateKeyPairSync, createVerify } from "node:crypto";

const PORT = 8789;
const BASE = `http://127.0.0.1:${PORT}`;
const ACCOUNT_FILE = new URL("./google-test-account.local.json", import.meta.url);
const DEV_VARS = new URL("../.dev.vars", import.meta.url);

// 1. A throwaway service account (never a real one) for the server to sign in with.
if (!fs.existsSync(ACCOUNT_FILE)) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(ACCOUNT_FILE, JSON.stringify({
    type: "service_account",
    client_email: "test@yard-sale-test.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    public_key: publicKey.export({ type: "spki", format: "pem" }), // only the mock uses this
    token_uri: `${BASE}/token`,
  }, null, 2));
}
const account = JSON.parse(fs.readFileSync(ACCOUNT_FILE, "utf8"));
{
  const forServer = { ...account };
  delete forServer.public_key;
  let vars = fs.existsSync(DEV_VARS) ? fs.readFileSync(DEV_VARS, "utf8") : "";
  vars = vars.split(/\r?\n/).filter((l) => l && !/^(GOOGLE_SERVICE_ACCOUNT|GOOGLE_API_BASE)=/.test(l)).join("\n");
  vars += `\nGOOGLE_API_BASE=${BASE}\nGOOGLE_SERVICE_ACCOUNT='${JSON.stringify(forServer)}'\n`;
  fs.writeFileSync(DEV_VARS, vars);
}

// 2. The pretend Google.
const ACCESS = "mock-access-token";
const consumed = new Set();
let signIns = 0;

function checkJwt(jwt) {
  const [h, c, s] = String(jwt).split(".");
  const v = createVerify("RSA-SHA256");
  v.update(`${h}.${c}`);
  if (!v.verify(account.public_key, Buffer.from(s, "base64url"))) return false;
  const claims = JSON.parse(Buffer.from(c, "base64url").toString());
  return claims.iss === account.client_email && claims.aud === `${BASE}/token` &&
    claims.scope === "https://www.googleapis.com/auth/androidpublisher";
}

http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const reply = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj ?? {})); };
    const url = new URL(req.url, BASE);

    if (req.method === "POST" && url.pathname === "/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer" || !checkJwt(p.get("assertion"))) {
        return reply(401, { error: "invalid_grant" });
      }
      signIns++;
      return reply(200, { access_token: ACCESS, expires_in: 3600, token_type: "Bearer" });
    }
    if (req.method === "GET" && url.pathname === "/debug") {
      return reply(200, { consumed: [...consumed], signIns });
    }

    const m = url.pathname.match(/^\/androidpublisher\/v3\/applications\/([^/]+)\/purchases\/products\/([^/]+)\/tokens\/([^/:]+)(:consume)?$/);
    if (!m) return reply(404, { error: "not found" });
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return reply(401, { error: "unauthenticated" });
    const [, pkg, product, rawToken, consume] = m;
    const token = decodeURIComponent(rawToken);
    if (pkg !== "io.github.circledrawings.yardsalehelper" || product !== "sale_pass_25") return reply(404, { error: "no such product" });
    if (token.startsWith("down-")) return reply(500, { error: "backend error" });

    const states = { good: 0, cancel: 1, pending: 2, used: 0 };
    const kind = token.split("-")[0];
    if (!(kind in states)) return reply(404, { error: "purchase not found" });
    if (consume) {
      if (kind !== "good" && kind !== "used") return reply(400, { error: "not consumable" });
      consumed.add(token);
      return reply(200, {});
    }
    reply(200, {
      kind: "androidpublisher#productPurchase",
      purchaseState: states[kind],
      consumptionState: kind === "used" || consumed.has(token) ? 1 : 0,
      orderId: `GPA.test-${token}`,
      purchaseType: 0, // a license tester's test purchase
      acknowledgementState: 0,
    });
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Pretend Google Play on ${BASE}`));

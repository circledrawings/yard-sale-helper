# Yard Sale Helper server

A small Cloudflare Worker between the app and Claude:

- holds the Claude API key (a Cloudflare secret, never in the app),
- gives each phone 3 free scans, caps scans per internet address per day, and caps the
  whole app's scans per day so the bill can't run away,
- checks Google Play purchases of the Sale pass (25 more scans) and adds them to the phone,
- never stores photos.

- `POST /scan {device, image}` → `{result, scansLeft}`
- `GET /status?device=…` → `{scansLeft, freeScans}`
- `POST /purchase {device, productId, purchaseToken}` → `{scansLeft, added}`. Safe to repeat:
  each purchase adds its scans once, then is "consumed" so the pack can be bought again.

The pricing rules (prompt and answer format) live in `../pricing.js`, shared with the app.

## Put it online (first time)

Needs Node.js and a free Cloudflare account.

```
cd server
npm install
npx wrangler login                          # opens Cloudflare in your browser: click Allow
npx wrangler d1 create yard-sale-helper     # copy the database_id it prints into wrangler.toml
npm run db:remote                           # creates the tables
npx wrangler secret put ANTHROPIC_API_KEY   # paste your Claude API key when asked
npx wrangler secret put IP_SALT             # type any long random text
npm run deploy                              # prints the server address
```

Then put the printed address (e.g. `https://yard-sale-helper.<you>.workers.dev`) in
`../config.js` as `DEFAULT_SERVER`.

## Switch on Google Play purchases

1. In Play Console, create an in-app product (one-time, consumable) with ID `sale_pass_25`.
2. In Google Cloud, create a service account and a JSON key for it. In Play Console →
   Users and permissions, invite its email with "View financial data" and "Manage orders".
3. `npx wrangler secret put GOOGLE_SERVICE_ACCOUNT` and paste the whole JSON key file.
4. `PLAY_PACKAGE` in `wrangler.toml` must match the Android app's package name.

Until then `/purchase` answers 503 and the app keeps the purchase to send again later.

## Handy switches (in `wrangler.toml`, then `npm run deploy`)

- `SCANS_ENABLED = "false"` pauses AI pricing for everyone at once.
- `FREE_SCANS`, `IP_DAILY_LIMIT`, `DAILY_BUDGET_SCANS` change the limits.
- `ALLOWED_ORIGINS` lists the websites allowed to use the server.

## Test locally (free, uses a pretend AI)

```
cp .dev.vars.example .dev.vars
npm run mock                                                     # terminal 1
npx wrangler d1 execute yard-sale-helper --local --file=schema.sql
npx wrangler dev --port 8787 --var FREE_SCANS:3 --var IP_DAILY_LIMIT:6   # terminal 2
node test/smoke.mjs                                              # terminal 3
```

Purchases: also run `npm run mock:google` (a pretend Google Play; its first run adds a
throwaway test account to `.dev.vars`) before starting `wrangler dev`, start it with
`--var IP_DAILY_LIMIT:100` on a fresh database, then `node test/purchase.mjs`.

On Windows with a very long folder path, add `--persist-to C:\some\short\folder` to the
`d1 execute` and `dev` commands (SQLite can't open files with very long paths).

# Yard Sale Helper server

A small Cloudflare Worker between the app and Claude:

- holds the Claude API key (a Cloudflare secret, never in the app),
- gives each phone 3 free scans, caps scans per internet address per day, and caps the
  whole app's scans per day so the bill can't run away,
- never stores photos.

`POST /scan {device, image}` → `{result, scansLeft}` · `GET /status?device=…` → `{scansLeft, freeScans}`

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

On Windows with a very long folder path, add `--persist-to C:\some\short\folder` to the
`d1 execute` and `dev` commands (SQLite can't open files with very long paths).

# Yard Sale Helper (prototype)

A phone-friendly web app for people holding a yard sale:

1. **Items**: open the live camera, point at your stuff and tap the shutter. A dot lands on
   each item with a line out to its price, and the total shows at the top. Move the phone
   around and the prices stay on your stuff (📌 freezes the picture). Tap a price to change
   it, and see buttons that open what the same kind of item sold for on eBay, Marketplace
   and Google Shopping. Then add them all and keep shooting. Or upload up to 12 photos from your gallery at once.
   Blurry/dark photos are flagged, unsure guesses get ⚠️, possibly valuable things get 💎.
   Add or fix anything by hand. Print price stickers (Avery 5160 size) or a price list.
2. **Sell**: tap items to ring them up, enter a haggled price, and pick cash or card/app.
3. **Results**: see total made, haggling, and leftovers. Mark leftovers to donate, or
   copy a ready-made Marketplace listing. Export a spreadsheet.

**Live app:** https://circledrawings.github.io/yard-sale-helper/
(on Android: open it in Chrome → ⋮ → Install app)

## Run it locally
```
python -m http.server 5173
```
Open http://localhost:5173. It starts in **Demo mode** (fake AI results, free).
For real pricing, paste a Claude API key in Settings (from platform.claude.com).

## Files
- `index.html`, `styles.css`: page and look
- `app.js`: all screens and logic (data saved in the browser's localStorage)
- `ai.js`: photo → pricing server (or your own key) → list of items with prices
- `pricing.js`: the AI prompt and answer format, shared with the server
- `config.js`: the pricing server's address
- `privacy.html`: the privacy policy (its web address goes in Play Console)
- `billing.js`: buying the Sale pass (25 more scans) with Google Play Billing
- `server/`: the pricing server (Cloudflare Worker)
- `image.js`: resizing, thumbnails, blur/darkness check (on-device)
- `tracker.js`: follows the camera's pan and zoom on-device so price tags stay on the items
- `sw.js`, `manifest.webmanifest`: makes it installable and work offline

## Pricing server
Photos are priced by a small Cloudflare Worker in `server/` that holds the Claude API key,
gives each phone 3 free scans and caps daily use (see `server/README.md`). The app finds it
through `config.js`. After the free scans, people can buy the **Sale pass: 25 scans for
$3.99** inside the Android app (Google Play Billing; on the website the app just says so). For your own testing you can still put a key in Settings → "For the
developer", or use Demo mode.

## Before publishing to the Play Store
- **Switch on payments**: create the `sale_pass_25` product in Play Console and connect the
  server to Google (see `server/README.md`).
- **Host it on HTTPS** and wrap it as an Android app with PWABuilder / Bubblewrap (a Trusted
  Web Activity) **with Play Billing turned on**, package `io.github.circledrawings.yardsalehelper`.

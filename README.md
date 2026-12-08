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
- `ai.js`: photo → Claude (`claude-opus-5-5`) → list of items with prices
- `image.js`: resizing, thumbnails, blur/darkness check (on-device)
- `tracker.js`: follows the camera's pan and zoom on-device so price tags stay on the items
- `sw.js`, `manifest.webmanifest`: makes it installable and work offline

## Before publishing to the Play Store
- **Move the API key to a server.** Right now the key sits in the browser (fine for testing on
  your own phone, unsafe for the public). Add a tiny backend that holds the key, forwards
  photos, and limits scans per user.
- **Add payments** (e.g. 3 free scans, then a $2.99 "sale pass").
- **Host it on HTTPS** and wrap it as an Android app with PWABuilder / Bubblewrap (a Trusted
  Web Activity), which needs PNG icons (192px and 512px).

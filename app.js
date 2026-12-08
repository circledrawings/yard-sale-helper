import { loadImage, toJpegDataUrl, makeThumb, checkQuality } from "./image.js";
import { priceItemsInPhoto, demoPriceItems, DEFAULT_MODEL, roundPrice } from "./ai.js";

/* =====================================================================
   Saved data (kept on this device in localStorage)
   ===================================================================== */
const STORE_KEY = "yardsale:v1";

function defaultState() {
  return {
    saleName: "My Yard Sale",
    items: [], // {id, name, price, qty, sold, category, note, thumb, valuable, after}
    txns: [], // {id, time, lines:[{itemId, name, price, qty}], listTotal, paid, method}
    settings: { apiKey: "", model: DEFAULT_MODEL, demo: true },
  };
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (saved && Array.isArray(saved.items)) {
      const d = defaultState();
      return { ...d, ...saved, settings: { ...d.settings, ...saved.settings } };
    }
  } catch { /* fall through */ }
  return defaultState();
}

let state = load();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    toast("Phone storage is full. Delete some items or photos.");
  }
}

/* =====================================================================
   Screen state (not saved)
   ===================================================================== */
const ui = {
  tab: "items",
  scan: null, // {img, preview, quality, status, result, error}
  photoMode: "scan", // "scan" = whole table, "single" = one item in the add form
  cart: [], // {key, itemId, name, price, qty}
  paid: "",
  method: "cash",
  search: "",
};

/* =====================================================================
   Helpers
   ===================================================================== */
const $ = (sel, root = document) => root.querySelector(sel);
const view = $("#view");
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function money(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return "$" + (Number.isInteger(v) ? v.toString() : v.toFixed(2));
}
function parseMoney(s) {
  const n = parseFloat(String(s).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}
const left = (item) => Math.max(0, item.qty - item.sold);
const inCart = (id) => ui.cart.filter((l) => l.itemId === id).reduce((a, l) => a + l.qty, 0);
const cartTotal = () => ui.cart.reduce((a, l) => a + l.price * l.qty, 0);
const totalMade = () => state.txns.reduce((a, t) => a + t.paid, 0);
const findItem = (id) => state.items.find((i) => i.id === id);

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 2600);
}

function openModal(html) {
  $("#modal-card").innerHTML = html;
  $("#modal").hidden = false;
  const first = $("#modal-card input");
  if (first && !first.dataset.noautofocus) setTimeout(() => first.focus(), 50);
}
function closeModal() {
  $("#modal").hidden = true;
  $("#modal-card").innerHTML = "";
}

function thumbHtml(item, cls = "thumb") {
  return item.thumb
    ? `<img class="${cls}" src="${item.thumb}" alt="">`
    : `<div class="${cls}">${emojiFor(item)}</div>`;
}
function emojiFor(item) {
  const c = `${item.category} ${item.name}`.toLowerCase();
  const map = [["book", "📚"], ["toy", "🧸"], ["kitchen", "🍳"], ["cloth", "👕"], ["shirt", "👕"], ["shoe", "👟"], ["tool", "🔧"], ["lamp", "💡"], ["game", "🎮"], ["electr", "🔌"], ["dvd", "📀"], ["furn", "🪑"], ["chair", "🪑"], ["bike", "🚲"], ["sport", "⚽"], ["decor", "🖼️"], ["dish", "🍽️"], ["glass", "🥛"]];
  for (const [k, e] of map) if (c.includes(k)) return e;
  return "🏷️";
}

/* =====================================================================
   Rendering
   ===================================================================== */
function render() {
  $("#sale-name").textContent = state.saleName || "My Yard Sale";
  const made = totalMade();
  $("#top-stat").textContent = state.txns.length ? `${money(made)} made` : `${state.items.length} items`;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === ui.tab));

  if (ui.tab === "items") view.innerHTML = ui.scan ? renderScan() : renderItems();
  else if (ui.tab === "sale") view.innerHTML = renderSell();
  else if (ui.tab === "summary") view.innerHTML = renderSummary();
  else view.innerHTML = renderSettings();
}

/* ---------- Items tab ---------- */
function renderItems() {
  const items = [...state.items].reverse();
  const potential = state.items.reduce((a, i) => a + i.price * left(i), 0);
  const pieces = state.items.reduce((a, i) => a + left(i), 0);
  const gems = state.items.filter((i) => i.valuable && left(i)).length;
  const actions = `
    <div class="actions">
      <button class="btn primary big" data-action="camera">📷 Take a photo</button>
      <button class="btn primary big" data-action="upload">🖼️ Upload photos</button>
      <button class="btn" data-action="add">＋ Add by hand</button>
      <button class="btn" data-action="print-menu" ${items.length ? "" : "disabled"}>🖨️ Print prices</button>
    </div>`;

  if (!items.length) {
    return `
      <h1>Get your sale ready</h1>
      ${actions}
      <div class="card empty">
        <div class="big">🏷️</div>
        <p><b>Line up some stuff on a table and snap a photo</b>, or upload photos you already took.<br>
        The app finds each item and suggests a yard-sale price.</p>
        <p class="small">Tip: spread things out, use good light, and take a few photos instead of one giant one.</p>
      </div>`;
  }

  return `
    <h1>Your items</h1>
    <div class="stat hero" style="margin-bottom:16px">
      <div class="l">💰 If everything sells, you'll make</div>
      <div class="v">${money(potential + totalMade())}</div>
      <div class="l">${pieces} piece${pieces === 1 ? "" : "s"} for sale${state.txns.length ? ` · ${money(totalMade())} already made` : ""}${gems ? ` · ${gems} 💎 to check` : ""}</div>
    </div>
    ${actions}
    <ul class="item-list">
      ${items.map(itemRow).join("")}
    </ul>`;
}

function itemRow(i) {
  const l = left(i);
  const badges = [
    i.qty > 1 ? `<span>${l} of ${i.qty} left</span>` : "",
    i.sold && !l ? `<span class="badge sold">Sold</span>` : "",
    i.valuable ? `<span class="badge gem">💎 Check value</span>` : "",
    i.lowConfidence ? `<span class="badge low">⚠️ Double-check</span>` : "",
  ].join("");
  return `
    <li class="item ${l ? "" : "is-out"}" data-action="edit" data-id="${i.id}">
      ${thumbHtml(i)}
      <div>
        <div class="name">${esc(i.name)}</div>
        <div class="meta">${badges || esc(i.category)}</div>
      </div>
      <div class="price">${money(i.price)}${i.qty > 1 ? '<div class="small muted">each</div>' : ""}</div>
    </li>`;
}

/* ---------- Scan flow ---------- */
function renderScan() {
  const s = ui.scan;
  const back = `<button class="btn ghost sm" data-action="scan-cancel">← Back</button>`;

  const many = s.photos.length > 1;
  const photosHtml = (removable) => many
    ? `<div class="photo-grid">${s.photos.map((p, i) => `
        <div class="photo-cell">
          <img src="${p.preview}" alt="Photo ${i + 1}">
          <span class="flag ${p.quality.problems.length ? "" : "ok"}">${p.quality.problems.length ? "⚠️ " + p.quality.problems.join(", ") : `#${i + 1}`}</span>
          ${removable ? `<button class="rm" data-action="photo-remove" data-idx="${i}" aria-label="Remove photo">✕</button>` : ""}
        </div>`).join("")}</div>`
    : `<img class="photo-preview" src="${s.photos[0].preview}" alt="Your photo">`;

  if (s.status === "check") {
    const bad = s.photos.filter((p) => p.quality.problems.length);
    let warn;
    if (!bad.length) warn = `<div class="notice ok">✅ ${many ? `All ${s.photos.length} photos look clear.` : "Photo looks clear."}</div>`;
    else if (!many) warn = `<div class="notice warn">⚠️ This photo looks <b>${bad[0].quality.problems.join(" and ")}</b>. A clearer photo gets better prices.</div>`;
    else warn = `<div class="notice warn">⚠️ ${bad.length} of ${s.photos.length} photos look blurry or dark. Tap ✕ to remove them, or keep them anyway.</div>`;
    return `
      <div class="stack">
        ${back}
        ${photosHtml(true)}
        ${warn}
        <button class="btn primary big block" data-action="scan-run">${bad.length && !many ? "Use it anyway" : `🔍 Find & price items${many ? ` in ${s.photos.length} photos` : ""}`}</button>
        <div class="actions">
          <button class="btn" data-action="camera">📷 ${many ? "Add a photo" : "Retake"}</button>
          <button class="btn" data-action="upload-more">🖼️ ${many ? "Add more" : "Pick other photos"}</button>
        </div>
      </div>`;
  }

  if (s.status === "loading") {
    const pct = Math.round((100 * s.done) / s.photos.length);
    return `
      <div class="stack" style="text-align:center">
        ${photosHtml(false)}
        <div class="spinner"></div>
        <p><b>Looking at your stuff…</b><br><span class="muted small" id="scan-progress-text">${many ? `${s.done} of ${s.photos.length} photos done` : "This usually takes 5–20 seconds."}</span></p>
        ${many ? `<div class="progress"><div id="scan-progress-bar" style="width:${pct}%"></div></div>` : ""}
      </div>`;
  }

  if (s.status === "error") {
    return `
      <div class="stack">
        ${back}
        ${photosHtml(false)}
        <div class="notice warn">😕 ${esc(s.error)}</div>
        <button class="btn primary block" data-action="scan-run">Try again</button>
        <button class="btn block" data-action="add">＋ Add items by hand instead</button>
      </div>`;
  }

  // Review
  const r = s.result;
  const label = (i) => (many ? `Photo ${i + 1}: ` : "");
  const notices = [];
  if (state.settings.demo) notices.push(`<div class="notice warn">🧪 <b>Demo mode:</b> these are made-up results. Add your API key in Settings for real pricing.</div>`);
  r.failed.forEach((f) => notices.push(`<div class="notice warn">😕 ${label(f.idx)}${esc(f.error)}</div>`));
  r.perPhoto.forEach((p) => {
    if (p.photoQuality !== "good") {
      const why = { blurry: "a bit blurry", too_dark: "too dark", too_far: "taken from too far away", cluttered: "very cluttered" }[p.photoQuality] || "hard to read";
      notices.push(`<div class="notice warn">📷 ${label(p.idx)}The photo was ${why}, so some guesses may be off.</div>`);
    }
    if (p.missedHint) notices.push(`<div class="notice warn">👀 ${label(p.idx)}${esc(p.missedHint)} <div style="margin-top:8px"><button class="btn sm" data-action="add-snap">📷 Add a close-up</button></div></div>`);
  });
  if (r.items.some((i) => i.maybeValuable)) notices.push(`<div class="notice gem">💎 Some things might be worth more than a yard-sale price. Check them before selling cheap.</div>`);

  const chosen = r.items.filter((i) => i.keep).length;
  return `
    <div class="stack">
      ${back}
      <h1>Found ${r.items.length} thing${r.items.length === 1 ? "" : "s"}</h1>
      ${r.items.length ? `<div class="stat hero" id="scan-total">${scanTotalHtml()}</div>` : ""}
      ${notices.join("")}
      <div class="card">
        ${r.items.length ? r.items.map(foundRow).join("") : `<p class="muted">No items found. Try a closer photo, or add them by hand.</p>`}
      </div>
      <button class="btn primary big block" data-action="scan-accept" ${chosen ? "" : "disabled"}>${acceptLabel()}</button>
      <div class="actions">
        <button class="btn" data-action="add">＋ It missed something</button>
        <button class="btn" data-action="upload">🖼️ More photos</button>
      </div>
    </div>`;
}

/** Dollar total of the checked items in the scan results (price × how many). */
function scanTotals() {
  const t = { count: 0, total: 0, low: 0, high: 0, gems: 0 };
  for (const it of ui.scan.result.items) {
    if (!it.keep) continue;
    const qty = Math.max(1, parseInt(it.quantity, 10) || 1);
    const price = parseMoney(it.price);
    t.count += qty;
    t.total += price * qty;
    t.low += (it.low || price) * qty;
    t.high += Math.max(it.high || 0, price) * qty;
    if (it.maybeValuable) t.gems++;
  }
  return t;
}

function scanTotalHtml() {
  const t = scanTotals();
  const range = t.high > t.low ? `range ${money(t.low)}–${money(t.high)}` : "";
  return `
    <div class="l">💰 All this could make you about</div>
    <div class="v">${money(t.total)}</div>
    <div class="l">${t.count} piece${t.count === 1 ? "" : "s"}${range ? ` · ${range}` : ""}${t.gems ? ` · plus ${t.gems} 💎 that might be worth more` : ""}</div>`;
}

function acceptLabel() {
  const t = scanTotals();
  const chosen = ui.scan.result.items.filter((i) => i.keep).length;
  return chosen ? `Add ${chosen} item${chosen === 1 ? "" : "s"} · ${money(t.total)}` : "Add 0 items";
}

function foundRow(it, idx) {
  const badges = [
    it.confidence === "low" ? `<span class="badge low">⚠️ Not sure what this is</span>` : "",
    it.maybeValuable ? `<span class="badge gem">💎 Might be valuable</span>` : "",
    it.low && it.high && it.high > it.low ? `<span class="badge">${money(it.low)}–${money(it.high)}</span>` : "",
  ].join(" ");
  return `
    <div class="found">
      <input type="checkbox" data-found="${idx}" data-field="keep" ${it.keep ? "checked" : ""} aria-label="Keep this item">
      <div>
        <div class="found-fields">
          <input type="text" value="${esc(it.name)}" data-found="${idx}" data-field="name" aria-label="Name">
          <label class="field"><span>Price each</span><div class="money-input"><input type="text" inputmode="decimal" value="${it.price}" data-found="${idx}" data-field="price" aria-label="Price"></div></label>
          <label class="field"><span>How many</span><input type="number" min="1" value="${it.quantity}" data-found="${idx}" data-field="quantity" aria-label="Quantity"></label>
        </div>
        <div class="row wrap" style="margin-top:6px">${badges} <span class="where">${ui.scan.photos.length > 1 ? `Photo ${it.photoIdx + 1} · ` : ""}${esc(it.where)}</span></div>
        ${it.note ? `<div class="small muted" style="margin-top:4px">${esc(it.note)}</div>` : ""}
      </div>
    </div>`;
}

const MAX_PHOTOS = 12;

/** Load the chosen photos. `add` keeps the photos already picked (the "Add more" button). */
async function startScanWithFiles(files, add = false) {
  const list = [...files].filter((f) => f.type.startsWith("image/") || !f.type);
  if (!list.length) return;
  const photos = add && ui.scan?.status === "check" ? [...ui.scan.photos] : [];
  let skipped = 0;
  for (const file of list) {
    if (photos.length >= MAX_PHOTOS) { skipped++; continue; }
    try {
      const img = await loadImage(file);
      photos.push({ img, preview: toJpegDataUrl(img), quality: checkQuality(img) });
    } catch {
      skipped++;
    }
  }
  if (skipped) toast(photos.length >= MAX_PHOTOS ? `Up to ${MAX_PHOTOS} photos at a time. Some were left out.` : `${skipped} file(s) couldn't be opened.`);
  if (!photos.length) return;
  ui.scan = { photos, status: "check" };
  ui.tab = "items";
  window.scrollTo(0, 0);
  render();
}

async function runScan() {
  const s = ui.scan;
  s.status = "loading";
  s.done = 0;
  render();

  const priceOne = (photo) =>
    state.settings.demo
      ? demoPriceItems()
      : priceItemsInPhoto(photo.preview, { apiKey: state.settings.apiKey, model: state.settings.model });

  // Price up to 3 photos at the same time.
  const outcomes = new Array(s.photos.length);
  let next = 0;
  const worker = async () => {
    while (next < s.photos.length) {
      const idx = next++;
      try {
        outcomes[idx] = { ok: true, value: await priceOne(s.photos[idx]) };
      } catch (e) {
        outcomes[idx] = { ok: false, error: e.message };
      }
      s.done++;
      const text = $("#scan-progress-text"), bar = $("#scan-progress-bar");
      if (text && s.photos.length > 1) text.textContent = `${s.done} of ${s.photos.length} photos done`;
      if (bar) bar.style.width = `${Math.round((100 * s.done) / s.photos.length)}%`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, s.photos.length) }, worker));

  const result = { items: [], perPhoto: [], failed: [] };
  outcomes.forEach((o, idx) => {
    if (!o.ok) { result.failed.push({ idx, error: o.error }); return; }
    result.perPhoto.push({ idx, photoQuality: o.value.photoQuality, missedHint: o.value.missedHint });
    o.value.items.forEach((it) => result.items.push({ ...it, keep: true, photoIdx: idx }));
  });

  if (!result.perPhoto.length) {
    s.error = result.failed[0]?.error || "Something went wrong.";
    s.status = "error";
  } else {
    s.result = result;
    s.status = "review";
  }
  if (ui.scan === s) render();
}

function acceptScan() {
  const s = ui.scan;
  const keep = s.result.items.filter((i) => i.keep && i.name.trim());
  for (const it of keep) {
    state.items.push({
      id: uid(),
      name: it.name.trim(),
      price: parseMoney(it.price),
      qty: Math.max(1, parseInt(it.quantity, 10) || 1),
      sold: 0,
      category: it.category,
      note: it.note,
      thumb: makeThumb(s.photos[it.photoIdx].img, it.box),
      valuable: it.maybeValuable,
      lowConfidence: it.confidence === "low",
    });
  }
  save();
  ui.scan = null;
  render();
  toast(`Added ${keep.length} item${keep.length === 1 ? "" : "s"} ✅`);
}

/* ---------- Add / edit item ---------- */
function openItemForm(item = null) {
  const i = item || { name: "", price: "", qty: 1, note: "", category: "" };
  ui.editing = item ? item.id : null;
  ui.pendingThumb = item ? item.thumb || null : null;
  openModal(`
    <h2 style="margin-top:0">${item ? "Edit item" : "Add an item"}</h2>
    <div class="stack">
      <div class="row">
        <div id="form-thumb">${thumbHtml({ ...i, thumb: ui.pendingThumb })}</div>
        <div>
          <div class="small muted" style="margin-bottom:4px">${item ? "Change photo" : "Add a photo and AI fills it in"}</div>
          <div class="row">
            <button class="btn sm" data-action="form-camera">📷 Camera</button>
            <button class="btn sm" data-action="form-gallery">🖼️ Gallery</button>
          </div>
        </div>
      </div>
      <div id="form-ai" class="small muted" hidden></div>
      <label class="field"><span>What is it?</span><input type="text" id="f-name" value="${esc(i.name)}" placeholder="e.g. Box of DVDs" ${item ? 'data-noautofocus="1"' : ""}></label>
      <div class="row">
        <label class="field" style="flex:1"><span>Price (each)</span><div class="money-input"><input type="text" inputmode="decimal" id="f-price" value="${i.price === "" ? "" : i.price}" placeholder="1"></div></label>
        <label class="field" style="width:110px"><span>How many</span><input type="number" min="1" id="f-qty" value="${i.qty}"></label>
      </div>
      <label class="field"><span>Note (optional)</span><input type="text" id="f-note" value="${esc(i.note)}" placeholder="e.g. works, missing lid"></label>
      ${item && item.sold ? `<p class="small muted">${item.sold} sold so far.</p>` : ""}
      <button class="btn primary big block" data-action="form-save">${item ? "Save" : "Add item"}</button>
      <div class="row">
        <button class="btn ghost" data-action="close">Cancel</button>
        <span class="spacer"></span>
        ${item ? `<button class="btn ghost danger" data-action="form-delete">Delete</button>` : ""}
      </div>
    </div>`);
}

function saveItemForm() {
  const name = $("#f-name").value.trim();
  if (!name) { toast("Give it a name first."); return; }
  const fields = {
    name,
    price: parseMoney($("#f-price").value),
    qty: Math.max(1, parseInt($("#f-qty").value, 10) || 1),
    note: $("#f-note").value.trim(),
    thumb: ui.pendingThumb,
  };
  if (ui.editing) {
    const item = findItem(ui.editing);
    Object.assign(item, fields, { lowConfidence: false });
    if (item.qty < item.sold) item.qty = item.sold;
  } else {
    state.items.push({ id: uid(), sold: 0, category: ui.pendingCategory || "", valuable: !!ui.pendingValuable, ...fields });
  }
  ui.pendingCategory = ui.pendingValuable = null;
  save();
  closeModal();
  render();
  toast(ui.editing ? "Saved" : "Item added ✅");
}

/** A close-up of one item: make a thumbnail and let the AI fill in the name and price. */
async function snapSingle(file) {
  let img;
  try { img = await loadImage(file); } catch (e) { toast(e.message); return; }
  ui.pendingThumb = makeThumb(img);
  const thumbBox = $("#form-thumb");
  if (thumbBox) thumbBox.innerHTML = `<img class="thumb" src="${ui.pendingThumb}" alt="">`;
  const info = $("#form-ai");
  if (!info) return;
  const q = checkQuality(img);
  info.hidden = false;
  info.textContent = q.problems.length ? `Photo looks ${q.problems.join(" and ")}… pricing anyway.` : "Pricing it…";
  try {
    const result = state.settings.demo
      ? await demoPriceItems().then((r) => ({ ...r, items: [r.items[0]] }))
      : await priceItemsInPhoto(toJpegDataUrl(img), { apiKey: state.settings.apiKey, model: state.settings.model });
    const it = result.items[0];
    if (!$("#f-name")) return; // form was closed
    if (!it) { info.textContent = "Couldn't tell what that is. Type the name and price."; return; }
    $("#f-name").value = it.name;
    $("#f-price").value = it.price;
    $("#f-qty").value = it.quantity;
    if (it.note) $("#f-note").value = it.note;
    ui.pendingCategory = it.category;
    ui.pendingValuable = it.maybeValuable;
    info.textContent = (state.settings.demo ? "🧪 Demo guess. " : "") +
      (it.confidence === "low" ? "⚠️ Not sure about this one. Double-check it." : "✅ Filled in. Change anything you disagree with.") +
      (it.maybeValuable ? " 💎 Might be worth more, so check before selling cheap." : "");
  } catch (e) {
    info.textContent = `${e.message} You can type it in instead.`;
  }
}

/* ---------- Printing ---------- */
function openPrintMenu() {
  openModal(`
    <h2 style="margin-top:0">Print prices</h2>
    <div class="stack">
      <button class="btn block big" data-action="print-stickers">🏷️ Price stickers<br></button>
      <p class="small muted" style="margin-top:4px">Fits standard 30-per-sheet address labels (1" × 2⅝", like Avery 5160), or plain paper you cut up.</p>
      <button class="btn block big" data-action="print-sheet">📄 Price list (one page)</button>
      <p class="small muted" style="margin-top:4px">Tape it to the table or keep it at the cash box.</p>
      <button class="btn ghost block" data-action="close">Cancel</button>
    </div>`);
}

function printStickers() {
  const items = state.items.filter((i) => left(i) > 0);
  $("#print-area").innerHTML = `<div class="stickers">${items
    .map((i) => `<div class="sticker"><div class="sp">${money(i.price)}${i.qty > 1 ? '<span style="font-size:11pt"> each</span>' : ""}</div><div class="sn">${esc(i.name)}</div></div>`)
    .join("")}</div>`;
  closeModal();
  setTimeout(() => window.print(), 50);
}

function printSheet() {
  const items = [...state.items].filter((i) => left(i) > 0).sort((a, b) => a.name.localeCompare(b.name));
  $("#print-area").innerHTML = `
    <h1 style="font-size:20pt;margin:0 0 8pt">${esc(state.saleName)} — Prices</h1>
    <table class="price-sheet"><tbody>
      ${items.map((i) => `<tr><td>${esc(i.name)}${i.qty > 1 ? ` <i>(${left(i)})</i>` : ""}</td><td class="p">${money(i.price)}${i.qty > 1 ? " ea" : ""}</td></tr>`).join("")}
    </tbody></table>`;
  closeModal();
  setTimeout(() => window.print(), 50);
}

/* ---------- Sell tab ---------- */
function renderSell() {
  const available = state.items.filter((i) => left(i) > 0);
  const quick = [0.25, 0.5, 1, 2, 5, 10];
  return `
    <h1>Ring up a sale</h1>
    <input type="search" id="sell-search" placeholder="🔍 Search your items" value="${esc(ui.search)}">
    <div class="quick" style="margin-top:10px">
      ${quick.map((q) => `<button class="btn sm" data-action="quick" data-amount="${q}">＋${money(q)}</button>`).join("")}
      <button class="btn sm" data-action="quick-other">＋ Other</button>
    </div>
    ${available.length ? `<div class="sell-grid" id="sell-grid">${sellTiles()}</div>`
      : `<div class="card empty"><div class="big">💵</div><p>${state.items.length ? "Everything is sold! 🎉" : "No items yet."}<br>
         Use the quick buttons above for anything without a sticker.</p></div>`}
    ${renderCart()}`;
}

function sellTiles() {
  const q = ui.search.trim().toLowerCase();
  const items = state.items.filter((i) => left(i) > 0 && (!q || i.name.toLowerCase().includes(q)));
  if (!items.length) return `<p class="muted">No matches.</p>`;
  return items
    .map((i) => {
      const avail = left(i) - inCart(i.id);
      return `
      <button class="tile ${inCart(i.id) ? "in-cart" : ""}" data-action="cart-add" data-id="${i.id}" ${avail > 0 ? "" : "disabled"}>
        ${thumbHtml(i)}
        <div class="t-name">${esc(i.name)}</div>
        <div class="row"><span class="t-price">${money(i.price)}</span><span class="spacer"></span>
        ${i.qty > 1 || inCart(i.id) ? `<span class="t-left">${avail} left</span>` : ""}</div>
      </button>`;
    })
    .join("");
}

function renderCart() {
  if (!ui.cart.length) return "";
  const total = cartTotal();
  return `
    <div class="cart">
      <div class="cart-lines">
        ${ui.cart.map((l) => `
          <div class="cart-line">
            <button class="x" data-action="cart-remove" data-key="${l.key}" aria-label="Remove">−</button>
            <span>${esc(l.name)}${l.qty > 1 ? ` ×${l.qty}` : ""}</span>
            <span class="spacer"></span>
            <b>${money(l.price * l.qty)}</b>
          </div>`).join("")}
      </div>
      <div class="cart-total">
        <div>
          <div class="muted small">Total</div>
          <div class="price" style="font-size:28px">${money(total)}</div>
        </div>
        <label class="field"><span>They paid (haggled?)</span>
          <div class="money-input"><input type="text" inputmode="decimal" id="paid" value="${esc(ui.paid)}" placeholder="${total}" data-noautofocus="1"></div>
        </label>
      </div>
      <div class="seg" style="margin:10px 0">
        <button data-action="method" data-method="cash" class="${ui.method === "cash" ? "on" : ""}">💵 Cash</button>
        <button data-action="method" data-method="other" class="${ui.method === "other" ? "on" : ""}">📱 Card / app</button>
      </div>
      <div class="row">
        <button class="btn ghost" data-action="cart-clear">Clear</button>
        <button class="btn primary big" style="flex:1" data-action="checkout">✓ Done: ${money(ui.paid === "" ? total : parseMoney(ui.paid))}</button>
      </div>
    </div>`;
}

function addToCart(item) {
  if (left(item) - inCart(item.id) <= 0) return;
  const line = ui.cart.find((l) => l.itemId === item.id);
  if (line) line.qty++;
  else ui.cart.push({ key: uid(), itemId: item.id, name: item.name, price: item.price, qty: 1 });
  render();
}

function addQuick(amount, name = "Misc item") {
  ui.cart.push({ key: uid(), itemId: null, name, price: amount, qty: 1 });
  render();
}

function checkout() {
  if (!ui.cart.length) return;
  const listTotal = cartTotal();
  const paid = ui.paid === "" ? listTotal : parseMoney(ui.paid);
  for (const l of ui.cart) {
    const item = l.itemId && findItem(l.itemId);
    if (item) item.sold = Math.min(item.qty, item.sold + l.qty);
  }
  state.txns.push({
    id: uid(),
    time: Date.now(),
    lines: ui.cart.map(({ itemId, name, price, qty }) => ({ itemId, name, price, qty })),
    listTotal,
    paid,
    method: ui.method,
  });
  save();
  ui.cart = [];
  ui.paid = "";
  ui.method = "cash";
  render();
  toast(`Sale recorded: ${money(paid)} 🎉`);
}

/* ---------- Results tab ---------- */
function renderSummary() {
  const made = totalMade();
  const sales = state.txns.length;
  const itemsSold = state.txns.reduce((a, t) => a + t.lines.reduce((b, l) => b + l.qty, 0), 0);
  const haggled = state.txns.reduce((a, t) => a + Math.max(0, t.listTotal - t.paid), 0);
  const cash = state.txns.filter((t) => t.method === "cash").reduce((a, t) => a + t.paid, 0);
  const leftovers = state.items.filter((i) => left(i) > 0);
  const leftoverValue = leftovers.reduce((a, i) => a + i.price * left(i), 0);

  const recent = [...state.txns].reverse().slice(0, 30);
  return `
    <h1>Results</h1>
    <div class="stats">
      <div class="stat hero"><div class="l">You made</div><div class="v">${money(made)}</div>
        <div class="l">${money(cash)} cash · ${money(made - cash)} card/app</div></div>
      <div class="stat"><div class="v">${sales}</div><div class="l">sales</div></div>
      <div class="stat"><div class="v">${itemsSold}</div><div class="l">items sold</div></div>
      <div class="stat"><div class="v">${money(haggled)}</div><div class="l">given up haggling</div></div>
      <div class="stat"><div class="v">${leftovers.reduce((a, i) => a + left(i), 0)}</div><div class="l">left (${money(leftoverValue)})</div></div>
    </div>

    <h2>What's left</h2>
    ${leftovers.length ? `
      <div class="row wrap" style="margin-bottom:10px">
        <button class="btn sm" data-action="donate-all">🎁 Donate all the rest</button>
        <button class="btn sm" data-action="copy-donations">📋 Copy donation list</button>
      </div>
      <ul class="item-list">${leftovers.map(leftoverRow).join("")}</ul>`
      : `<p class="muted">${state.items.length ? "Nothing left. You sold it all! 🎉" : "No items yet."}</p>`}

    <h2>Sales</h2>
    ${recent.length ? `<div class="card">${recent.map(txnRow).join("")}</div>` : `<p class="muted">No sales yet. Ring them up on the Sell tab.</p>`}

    <h2>More</h2>
    <div class="actions">
      <button class="btn" data-action="export">⬇️ Export spreadsheet</button>
      <button class="btn danger" data-action="new-sale">🧹 Start a new sale</button>
    </div>`;
}

function leftoverRow(i) {
  const tag = i.after === "donate" ? `<span class="badge donate">🎁 Donate</span>` : i.after === "list" ? `<span class="badge">📱 Listing online</span>` : "";
  return `
    <li class="item" style="cursor:default">
      ${thumbHtml(i)}
      <div>
        <div class="name">${esc(i.name)}${left(i) > 1 ? ` ×${left(i)}` : ""}</div>
        <div class="meta">${tag}
          <button class="btn sm" data-action="mark-donate" data-id="${i.id}">🎁 Donate</button>
          <button class="btn sm" data-action="listing" data-id="${i.id}">📱 Sell online</button>
        </div>
      </div>
      <div class="price">${money(i.price)}</div>
    </li>`;
}

function txnRow(t) {
  const time = new Date(t.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const what = t.lines.map((l) => `${l.name}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join(", ");
  const haggle = t.paid < t.listTotal ? ` <span class="muted small">(was ${money(t.listTotal)})</span>` : "";
  return `
    <div class="txn">
      <div><div>${esc(what)}</div><div class="muted small">${time} · ${t.method === "cash" ? "cash" : "card/app"}</div></div>
      <div style="text-align:right;white-space:nowrap"><b>${money(t.paid)}</b>${haggle}<br>
        <button class="btn ghost sm danger" data-action="undo-txn" data-id="${t.id}">Undo</button></div>
    </div>`;
}

function listingText(i) {
  const onlinePrice = roundPrice(Math.max(i.price * 1.5, i.price + 2));
  return `${i.name}${left(i) > 1 ? ` (${left(i)} available)` : ""} - ${money(onlinePrice)}${left(i) > 1 ? " each" : ""}

Good used condition.${i.note ? ` ${i.note}.` : ""}
Pickup only. Cash or app payment.
Message me if interested!`;
}

function openListing(item) {
  item.after = "list";
  save();
  openModal(`
    <h2 style="margin-top:0">Sell "${esc(item.name)}" online</h2>
    <p class="small muted">Copy this into Facebook Marketplace, OfferUp, Craigslist, etc. Online buyers usually pay a bit more than yard-sale buyers.</p>
    <textarea id="listing-text">${esc(listingText(item))}</textarea>
    <div class="row" style="margin-top:12px">
      <button class="btn ghost" data-action="close">Close</button>
      <span class="spacer"></span>
      <button class="btn primary" data-action="copy-listing">📋 Copy</button>
    </div>`);
}

async function copyText(text, msg = "Copied ✅") {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast("Couldn't copy. Select the text and copy it by hand.");
  }
}

function exportCsv() {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Item", "Price each", "Quantity", "Sold", "Left", "After sale", "Note"]];
  for (const i of state.items) rows.push([i.name, i.price, i.qty, i.sold, left(i), i.after || "", i.note || ""]);
  rows.push([]);
  rows.push(["Sale time", "Items", "Sticker total", "Paid", "Method"]);
  for (const t of state.txns) {
    rows.push([new Date(t.time).toLocaleString(), t.lines.map((l) => `${l.name} x${l.qty}`).join("; "), t.listTotal, t.paid, t.method]);
  }
  const csv = rows.map((r) => r.map(q).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `${(state.saleName || "yard-sale").replace(/[^\w-]+/g, "-")}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- Settings tab ---------- */
function renderSettings() {
  const s = state.settings;
  return `
    <h1>Settings</h1>
    <div class="card stack">
      <label class="field"><span>Name of your sale</span><input type="text" id="set-name" value="${esc(state.saleName)}"></label>
    </div>

    <h2>AI pricing</h2>
    <div class="card stack">
      <label class="row" style="cursor:pointer">
        <input type="checkbox" id="set-demo" ${s.demo ? "checked" : ""} style="width:22px;height:22px;accent-color:var(--green)">
        <span><b>Demo mode</b><br><span class="small muted">Fake results, so you can try the app for free.</span></span>
      </label>
      <label class="field"><span>Claude API key (stays on this device only)</span>
        <input type="password" id="set-key" value="${esc(s.apiKey)}" placeholder="sk-ant-…" autocomplete="off"></label>
      <label class="field"><span>Model</span><input type="text" id="set-model" value="${esc(s.model)}"></label>
      <p class="small muted">Get a key from the Claude Console (platform.claude.com) → API keys. Each photo scan costs a few cents.
      This is for testing only: before publishing the app, the key must move to a server.</p>
      <button class="btn primary" data-action="save-settings">Save</button>
    </div>

    <h2>Install on your phone</h2>
    <div class="card"><p class="small" style="margin:0">Open this page in Chrome on your phone, tap <b>⋮</b> → <b>Add to Home screen</b>. It then works like an app, even offline (except AI pricing).</p></div>

    <h2>Your data</h2>
    <div class="actions">
      <button class="btn" data-action="export">⬇️ Export spreadsheet</button>
      <button class="btn danger" data-action="wipe">🗑️ Erase everything</button>
    </div>`;
}

function saveSettings() {
  state.saleName = $("#set-name").value.trim() || "My Yard Sale";
  state.settings.apiKey = $("#set-key").value.trim();
  state.settings.model = $("#set-model").value.trim() || DEFAULT_MODEL;
  state.settings.demo = $("#set-demo").checked;
  if (!state.settings.demo && !state.settings.apiKey) {
    toast("No API key, so Demo mode stays on.");
    state.settings.demo = true;
  } else {
    toast("Saved ✅");
  }
  save();
  render();
}

/* =====================================================================
   Events
   ===================================================================== */
/**
 * Open the camera or the gallery.
 * mode: "scan" = new set of photos, "add" = add to the photos already picked,
 *       "single" = one close-up for the add/edit form.
 */
function pickPhotos(source, mode) {
  ui.photoMode = mode;
  const input = $(source === "camera" ? "#camera-input" : "#upload-input");
  input.value = "";
  input.click();
}

/** Starting a new scan would throw away results that haven't been added yet, so ask first. */
function okToReplaceScan() {
  const s = ui.scan;
  if (s?.status === "review" && s.result.items.some((i) => i.keep)) {
    return confirm("Add the items you found first? Choosing new photos now throws away these results.\n\nOK = throw them away, Cancel = keep them");
  }
  return true;
}

for (const sel of ["#camera-input", "#upload-input"]) {
  $(sel).addEventListener("change", (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    if (ui.photoMode === "single") snapSingle(files[0]);
    else startScanWithFiles(files, ui.photoMode === "add");
  });
}

$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  ui.tab = b.dataset.tab;
  window.scrollTo(0, 0);
  render();
});

$("#modal").addEventListener("click", (e) => {
  if (e.target.id === "modal") closeModal();
});

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const id = el.dataset.id;
  switch (el.dataset.action) {
    case "camera":
      if (ui.scan?.status === "check") pickPhotos("camera", "add");
      else if (okToReplaceScan()) pickPhotos("camera", "scan");
      break;
    case "upload": if (okToReplaceScan()) pickPhotos("gallery", "scan"); break;
    case "upload-more": pickPhotos("gallery", "add"); break;
    case "photo-remove":
      ui.scan.photos.splice(Number(el.dataset.idx), 1);
      if (!ui.scan.photos.length) ui.scan = null;
      render();
      break;
    case "scan-run": runScan(); break;
    case "scan-cancel":
      if (ui.scan?.status === "review" && ui.scan.result.items.length &&
          !confirm("Throw away these results? You'd need to scan the photo again (and pay for it again).")) break;
      ui.scan = null; render();
      break;
    case "scan-accept": acceptScan(); break;
    case "add": openItemForm(); break;
    case "add-snap": openItemForm(); pickPhotos("camera", "single"); break;
    case "form-camera": pickPhotos("camera", "single"); break;
    case "form-gallery": pickPhotos("gallery", "single"); break;
    case "form-save": saveItemForm(); break;
    case "form-delete": {
      const item = findItem(ui.editing);
      if (item && confirm(`Delete "${item.name}"?`)) {
        state.items = state.items.filter((i) => i.id !== item.id);
        ui.cart = ui.cart.filter((l) => l.itemId !== item.id);
        save(); closeModal(); render();
      }
      break;
    }
    case "edit": openItemForm(findItem(id)); break;
    case "close": closeModal(); break;
    case "print-menu": openPrintMenu(); break;
    case "print-stickers": printStickers(); break;
    case "print-sheet": printSheet(); break;
    case "cart-add": addToCart(findItem(id)); break;
    case "cart-remove": {
      const l = ui.cart.find((x) => x.key === el.dataset.key);
      if (l && l.qty > 1) l.qty--;
      else ui.cart = ui.cart.filter((x) => x.key !== el.dataset.key);
      render();
      break;
    }
    case "cart-clear": ui.cart = []; ui.paid = ""; render(); break;
    case "quick": addQuick(Number(el.dataset.amount)); break;
    case "quick-other": {
      const amt = parseMoney(prompt("How much? (e.g. 3.50)") || "");
      if (amt > 0) addQuick(amt);
      break;
    }
    case "method": ui.method = el.dataset.method; render(); break;
    case "checkout": checkout(); break;
    case "undo-txn": {
      const t = state.txns.find((x) => x.id === id);
      if (t && confirm(`Undo this ${money(t.paid)} sale? The items go back on the table.`)) {
        for (const l of t.lines) {
          const item = l.itemId && findItem(l.itemId);
          if (item) item.sold = Math.max(0, item.sold - l.qty);
        }
        state.txns = state.txns.filter((x) => x.id !== id);
        save(); render();
      }
      break;
    }
    case "mark-donate": {
      const item = findItem(id);
      item.after = item.after === "donate" ? undefined : "donate";
      save(); render();
      break;
    }
    case "donate-all":
      state.items.filter((i) => left(i) > 0).forEach((i) => (i.after = "donate"));
      save(); render(); toast("Marked everything left for donation 🎁");
      break;
    case "copy-donations": {
      const list = state.items.filter((i) => left(i) > 0 && i.after === "donate");
      if (!list.length) { toast("Mark some items 🎁 Donate first."); break; }
      copyText(`Donated items (${new Date().toLocaleDateString()}):\n` +
        list.map((i) => `- ${i.name}${left(i) > 1 ? ` x${left(i)}` : ""}`).join("\n"), "Donation list copied (handy for tax receipts) ✅");
      break;
    }
    case "listing": openListing(findItem(id)); break;
    case "copy-listing": copyText($("#listing-text").value); break;
    case "export": exportCsv(); break;
    case "new-sale":
      if (confirm("Start a new sale? This clears all items and sales. (Export the spreadsheet first if you want a record.)")) {
        const settings = state.settings;
        state = { ...defaultState(), settings };
        ui.cart = []; ui.scan = null;
        save(); ui.tab = "items"; render();
      }
      break;
    case "save-settings": saveSettings(); break;
    case "wipe":
      if (confirm("Erase ALL items, sales and settings on this device? This can't be undone.")) {
        state = defaultState();
        ui.cart = []; ui.scan = null;
        save(); render();
      }
      break;
  }
});

// Typing in the scan review, the search box and the "paid" box.
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.found !== undefined && ui.scan?.result) {
    const it = ui.scan.result.items[Number(el.dataset.found)];
    const f = el.dataset.field;
    if (f === "keep") it.keep = el.checked;
    else it[f] = el.value;
    // Keep the dollar total and the Add button up to date while typing.
    const btn = $('[data-action="scan-accept"]');
    btn.textContent = acceptLabel();
    btn.disabled = !ui.scan.result.items.some((i) => i.keep);
    const box = $("#scan-total");
    if (box) box.innerHTML = scanTotalHtml();
  } else if (el.id === "sell-search") {
    ui.search = el.value;
    const grid = $("#sell-grid");
    if (grid) grid.innerHTML = sellTiles();
  } else if (el.id === "paid") {
    ui.paid = el.value;
    const btn = $('[data-action="checkout"]');
    if (btn) btn.textContent = `✓ Done: ${money(ui.paid === "" ? cartTotal() : parseMoney(ui.paid))}`;
  }
});

// Enter in the add/edit form saves it.
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !$("#modal").hidden && e.target.matches("#modal-card input")) saveItemForm();
  if (e.key === "Escape" && !$("#modal").hidden) closeModal();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

render();

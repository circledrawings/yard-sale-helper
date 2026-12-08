// Follows how the camera moves (pan left/right/up/down and zoom in/out) so price tags can stay
// stuck to the stuff in the live view. It works on any object: it doesn't recognise things,
// it just matches small textured patches of the picture from frame to frame.
//
// Everything runs on the phone on a tiny 160-pixel-wide grayscale copy of each frame.

const W0 = 160;              // width of the tracking image (full level)
const HALF0 = 6;             // patch half-size at full level (12×12 patches)
const HALF1 = 4;             // patch half-size at half level (8×8 patches)
const MAX_PATCHES = 30;
const GOOD_COST = 0.55;      // how different a match may look (0 = identical)

const ID = () => ({ s: 1, tx: 0, ty: 0 });
/** a∘b: apply b first, then a. Transforms are x' = s·x + t. */
const compose = (a, b) => ({ s: a.s * b.s, tx: a.s * b.tx + a.tx, ty: a.s * b.ty + a.ty });
const apply = (T, x, y) => ({ x: T.s * x + T.tx, y: T.s * y + T.ty });
const median = (arr) => {
  if (!arr.length) return 0;
  const a = [...arr].sort((p, q) => p - q);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

function downsample(img) {
  const w = img.w >> 1, h = img.h >> 1, g = new Float32Array(w * h), s = img.g, W = img.w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * W + 2 * x;
      g[y * w + x] = (s[i] + s[i + 1] + s[i + W] + s[i + W + 1]) * 0.25;
    }
  }
  return { g, w, h };
}

/** Copy a patch out of an image, minus its average brightness (so lighting changes matter less). */
function cutPatch(img, cx, cy, half) {
  const n = (2 * half) * (2 * half), v = new Float32Array(n);
  let k = 0, sum = 0;
  for (let y = cy - half; y < cy + half; y++) {
    for (let x = cx - half; x < cx + half; x++) { const p = img.g[y * img.w + x]; v[k++] = p; sum += p; }
  }
  const mean = sum / n;
  let mad = 0;
  for (let i = 0; i < n; i++) { v[i] -= mean; mad += Math.abs(v[i]); }
  return { v, mad: mad / n || 1 };
}

/** How different the patch looks at (cx,cy): sum of absolute differences, brightness evened out. */
function sadAt(img, patch, half, cx, cy, limit = Infinity) {
  const n = (2 * half) * (2 * half);
  let sum = 0;
  for (let y = cy - half; y < cy + half; y++) {
    const row = y * img.w;
    for (let x = cx - half; x < cx + half; x++) sum += img.g[row + x];
  }
  const mean = sum / n;
  let sad = 0, k = 0;
  for (let y = cy - half; y < cy + half && sad < limit; y++) {
    const row = y * img.w;
    for (let x = cx - half; x < cx + half; x++) sad += Math.abs(img.g[row + x] - mean - patch.v[k++]);
  }
  return sad;
}

/** Find where a patch went: best spot within `radius` of (px,py) in `img`, to a fraction of a pixel. */
function search(img, patch, half, px, py, radius) {
  const n = (2 * half) * (2 * half);
  const inside = (cx, cy) => cx - half >= 0 && cx + half <= img.w && cy - half >= 0 && cy + half <= img.h;
  let best = null;
  const x0 = Math.round(px), y0 = Math.round(py);
  for (let cy = y0 - radius; cy <= y0 + radius; cy++) {
    for (let cx = x0 - radius; cx <= x0 + radius; cx++) {
      if (!inside(cx, cy)) continue;
      const sad = sadAt(img, patch, half, cx, cy, best ? best.sad : Infinity);
      if (!best || sad < best.sad) best = { x: cx, y: cy, sad };
    }
  }
  if (!best) return null;
  // Fit a curve through the neighbours to get the spot between pixels.
  const sub = (a, b) => {
    const d = a - 2 * best.sad + b;
    return d > 0 ? Math.max(-0.5, Math.min(0.5, (a - b) / (2 * d))) : 0;
  };
  let fx = 0, fy = 0;
  if (inside(best.x - 1, best.y) && inside(best.x + 1, best.y)) {
    fx = sub(sadAt(img, patch, half, best.x - 1, best.y), sadAt(img, patch, half, best.x + 1, best.y));
  }
  if (inside(best.x, best.y - 1) && inside(best.x, best.y + 1)) {
    fy = sub(sadAt(img, patch, half, best.x, best.y - 1), sadAt(img, patch, half, best.x, best.y + 1));
  }
  return { x: best.x + fx, y: best.y + fy, cost: best.sad / n / patch.mad };
}

/** Pick textured spots spread over the picture (plain walls are useless for tracking). */
function pickPatches(img) {
  const cols = 6, rows = Math.max(4, Math.round((6 * img.h) / img.w));
  const margin = HALF0 + 2;
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const xa = Math.max(margin, Math.floor((c * img.w) / cols)), xb = Math.min(img.w - margin, Math.floor(((c + 1) * img.w) / cols));
      const ya = Math.max(margin, Math.floor((r * img.h) / rows)), yb = Math.min(img.h - margin, Math.floor(((r + 1) * img.h) / rows));
      let best = null;
      for (let y = ya; y < yb; y += 2) {
        for (let x = xa; x < xb; x += 2) {
          let e = 0;
          for (let yy = y - HALF0 + 1; yy < y + HALF0; yy += 2) {
            for (let xx = x - HALF0 + 1; xx < x + HALF0; xx += 2) {
              const i = yy * img.w + xx;
              e += Math.abs(img.g[i + 1] - img.g[i - 1]) + Math.abs(img.g[i + img.w] - img.g[i - img.w]);
            }
          }
          if (!best || e > best.e) best = { x, y, e };
        }
      }
      if (best && best.e > 400) out.push(best);
    }
  }
  out.sort((a, b) => b.e - a.e);
  return out.slice(0, MAX_PATCHES);
}

/** Best pan + zoom that moves points P onto points Q, ignoring bad matches. */
function fit(P, Q) {
  const ratios = [];
  for (let i = 0; i < P.length; i++) {
    for (let j = i + 1; j < P.length; j++) {
      const dp = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y);
      if (dp > 20) ratios.push(Math.hypot(Q[i].x - Q[j].x, Q[i].y - Q[j].y) / dp);
    }
  }
  const s = Math.min(2.5, Math.max(0.4, ratios.length ? median(ratios) : 1));
  const tx = median(P.map((p, i) => Q[i].x - s * p.x));
  const ty = median(P.map((p, i) => Q[i].y - s * p.y));
  const inliers = P.filter((p, i) => Math.hypot(s * p.x + tx - Q[i].x, s * p.y + ty - Q[i].y) < 2.5).length;
  return { s, tx, ty, inliers };
}

export class SceneTracker {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    this.reset();
  }

  reset() {
    this.ref = null;      // the frame we compare against
    this.base = ID();     // capture frame → ref frame
    this.T = ID();        // ref frame → current frame
    this.shown = ID();    // smoothed capture → current, for display
    this.lost = false;
    this.lostFrames = 0;
  }

  get active() { return !!this.ref; }

  grab(video) {
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return null;
    const w = W0, h = Math.max(8, Math.round((W0 * vh) / vw));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.ctx.drawImage(video, 0, 0, w, h);
    const d = this.ctx.getImageData(0, 0, w, h).data;
    const g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) g[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return { g, w, h };
  }

  /** Call at the moment the photo is taken. */
  start(video) {
    const f = this.grab(video);
    if (!f) return false;
    this.reset();
    this.size = { w: f.w, h: f.h };
    this.setRef(f);
    return true;
  }

  setRef(f) {
    this.ref = f;
    this.ref1 = downsample(f);
    this.patches = pickPatches(f).map((p) => ({
      x: p.x, y: p.y,
      p0: cutPatch(f, p.x, p.y, HALF0),
      p1: cutPatch(this.ref1, p.x >> 1, p.y >> 1, HALF1),
    }));
    this.T = ID();
  }

  /** Call often (10–30 times a second) while the camera is live. */
  update(video) {
    if (!this.ref) return;
    const f = this.grab(video);
    if (!f) return;
    if (f.w !== this.size.w || f.h !== this.size.h) { this.lost = true; return; } // phone was rotated
    if (this.patches.length < 4) { this.lost = true; return; }
    const f1 = downsample(f);

    // 1) Rough move, on the half-size picture with a wide search. If we lost track, also try
    //    "zoomed in a bit" and "zoomed out a bit" guesses, and keep the one that matches best.
    const r1 = this.lost ? 14 : 8;
    const scales = this.lost ? [1, 0.87, 1.15, 0.76, 1.3] : [1];
    let guess = null;
    for (const k of scales) {
      const Tk = compose({ s: k, tx: ((1 - k) * f.w) / 2, ty: ((1 - k) * f.h) / 2 }, this.T);
      const shifts = [];
      for (const p of this.patches) {
        const pred = apply(Tk, p.x, p.y);
        const m = search(f1, p.p1, HALF1, pred.x / 2, pred.y / 2, r1);
        if (m && m.cost < GOOD_COST) shifts.push({ dx: m.x * 2 - pred.x, dy: m.y * 2 - pred.y });
      }
      if (!guess || shifts.length > guess.shifts.length) guess = { Tk, shifts };
      if (shifts.length >= this.patches.length * 0.7) break;
    }
    const Tg = guess.Tk, shifts = guess.shifts;
    const roughX = median(shifts.map((s) => s.dx)), roughY = median(shifts.map((s) => s.dy));

    // 2) Exact spot of each patch, on the full picture, near the rough guess.
    const P = [], Q = [];
    for (const p of this.patches) {
      const pred = apply(Tg, p.x, p.y);
      const m = search(f, p.p0, HALF0, pred.x + roughX, pred.y + roughY, 3);
      if (m && m.cost < GOOD_COST) { P.push({ x: p.x, y: p.y }); Q.push({ x: m.x, y: m.y }); }
    }

    const T = P.length >= 5 ? fit(P, Q) : null;
    this.debug = { patches: this.patches.length, rough: shifts.length, matched: P.length, inliers: T?.inliers ?? 0 };
    if (!T || T.inliers < 5) return this.markLost();

    this.T = { s: T.s, tx: T.tx, ty: T.ty };
    this.lost = false;
    this.lostFrames = 0;

    // 3) Moved a lot from the reference? Start comparing against this frame instead,
    //    so tracking keeps working over long pans and big zooms.
    const far = Math.abs(T.s - 1) > 0.12 || Math.hypot(T.tx, T.ty) > f.w * 0.22 || T.inliers < this.patches.length * 0.6;
    if (far) {
      this.base = compose(this.T, this.base);
      this.setRef(f);
    }

    // Smooth what's shown so tags don't jitter.
    const target = compose(this.T, this.base);
    const a = 0.6;
    this.shown = {
      s: this.shown.s + (target.s - this.shown.s) * a,
      tx: this.shown.tx + (target.tx - this.shown.tx) * a,
      ty: this.shown.ty + (target.ty - this.shown.ty) * a,
    };
  }

  markLost() {
    this.lost = true;
    this.lostFrames++;
  }

  /** Where a point of the original photo (0..1, 0..1) is now in the live frame (0..1, 0..1). */
  map(nx, ny) {
    if (!this.ref) return { x: nx, y: ny };
    const p = apply(this.shown, nx * this.size.w, ny * this.size.h);
    return { x: p.x / this.size.w, y: p.y / this.size.h, s: this.shown.s };
  }
}

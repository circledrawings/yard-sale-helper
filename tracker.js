// Follows how the camera moves (pan, zoom, and tilting the phone) so price tags can stay
// stuck to the stuff in the live view. It works on any object: it doesn't recognise things,
// it just matches small textured patches of the picture from frame to frame.
//
// Everything runs on the phone on a tiny 160-pixel-wide grayscale copy of each frame.

const W0 = 160;              // width of the tracking image (full level)
const HALF0 = 6;             // patch half-size at full level (12×12 patches)
const HALF1 = 4;             // patch half-size at half level (8×8 patches)
const MAX_PATCHES = 30;
const GOOD_COST = 0.7;       // how different a match may look (0 = identical); real cameras are grainy

// A move of the picture: zoom + turn (a, b) and slide (tx, ty).
// x' = a·x − b·y + tx,  y' = b·x + a·y + ty   (a = zoom·cos(turn), b = zoom·sin(turn))
const ID = () => ({ a: 1, b: 0, tx: 0, ty: 0 });
/** p∘q: do q first, then p. */
const compose = (p, q) => ({
  a: p.a * q.a - p.b * q.b, b: p.a * q.b + p.b * q.a,
  tx: p.a * q.tx - p.b * q.ty + p.tx, ty: p.b * q.tx + p.a * q.ty + p.ty,
});
const apply = (T, x, y) => ({ x: T.a * x - T.b * y + T.tx, y: T.b * x + T.a * y + T.ty });
/** Zoom by k and turn by th around the point (cx, cy). */
const around = (k, th, cx, cy) => {
  const a = k * Math.cos(th), b = k * Math.sin(th);
  return { a, b, tx: cx - (a * cx - b * cy), ty: cy - (b * cx + a * cy) };
};
const zoomOf = (T) => Math.hypot(T.a, T.b);
const turnOf = (T) => Math.atan2(T.b, T.a);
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

/** Best slide + zoom + turn that moves points P onto points Q, ignoring bad matches. */
function fit(P, Q) {
  const ratios = [], turns = [];
  for (let i = 0; i < P.length; i++) {
    for (let j = i + 1; j < P.length; j++) {
      const px = P[j].x - P[i].x, py = P[j].y - P[i].y, qx = Q[j].x - Q[i].x, qy = Q[j].y - Q[i].y;
      const dp = Math.hypot(px, py);
      if (dp <= 20) continue;
      ratios.push(Math.hypot(qx, qy) / dp);
      let d = Math.atan2(qy, qx) - Math.atan2(py, px);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      turns.push(d);
    }
  }
  const k = Math.min(2.5, Math.max(0.4, ratios.length ? median(ratios) : 1));
  const th = Math.min(0.6, Math.max(-0.6, turns.length ? median(turns) : 0));
  const a = k * Math.cos(th), b = k * Math.sin(th);
  const tx = median(P.map((p, i) => Q[i].x - (a * p.x - b * p.y)));
  const ty = median(P.map((p, i) => Q[i].y - (b * p.x + a * p.y)));
  const T = { a, b, tx, ty };
  const inliers = P.filter((p, i) => { const m = apply(T, p.x, p.y); return Math.hypot(m.x - Q[i].x, m.y - Q[i].y) < 3; }).length;
  return { T, inliers };
}

// Extra guesses to try after losing track: [zoom, turn].
const OTHERS = [[0.87, 0], [1.15, 0], [1, 0.15], [1, -0.15], [0.76, 0], [1.3, 0], [1, 0.3], [1, -0.3]];

export class SceneTracker {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    this.reset();
  }

  reset() {
    this.home = null;      // the moment the photo was taken (never changes)
    this.cur = null;       // the frame we compare against right now
    this.base = ID();      // photo → cur
    this.T = ID();         // cur → live frame
    this.shown = ID();     // smoothed photo → live frame, for display
    this.lastGood = ID();  // photo → live frame, last time we were sure
    this.lost = false;
    this.lostFrames = 0;
    this.frame = 0;
  }

  get active() { return !!this.home; }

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

  makeRef(f) {
    const f1 = downsample(f);
    return {
      f1,
      patches: pickPatches(f).map((p) => ({
        x: p.x, y: p.y,
        p0: cutPatch(f, p.x, p.y, HALF0),
        p1: cutPatch(f1, p.x >> 1, p.y >> 1, HALF1),
      })),
    };
  }

  /** Call at the moment the photo is taken. */
  start(video) {
    const f = this.grab(video);
    if (!f) return false;
    this.reset();
    this.size = { w: f.w, h: f.h };
    this.home = this.cur = this.makeRef(f);
    return true;
  }

  /** Find a reference frame's patches in the live frame f, starting from the guess `pred`. */
  match(ref, pred, f, f1, radius, tries) {
    if (ref.patches.length < 5) return null;
    // 1) Rough move, on the half-size picture with a wide search; keep the best of the guesses.
    let guess = null;
    for (const [k, th] of tries) {
      const Tk = compose(around(k, th, f.w / 2, f.h / 2), pred);
      const shifts = [];
      for (const p of ref.patches) {
        const q = apply(Tk, p.x, p.y);
        const m = search(f1, p.p1, HALF1, q.x / 2, q.y / 2, radius);
        if (m && m.cost < GOOD_COST) shifts.push({ dx: m.x * 2 - q.x, dy: m.y * 2 - q.y });
      }
      if (!guess || shifts.length > guess.shifts.length) guess = { Tk, shifts };
      if (shifts.length >= ref.patches.length * 0.7) break;
    }
    const roughX = median(guess.shifts.map((s) => s.dx)), roughY = median(guess.shifts.map((s) => s.dy));
    // 2) Exact spot of each patch, on the full picture, near the rough guess.
    const P = [], Q = [];
    for (const p of ref.patches) {
      const q = apply(guess.Tk, p.x, p.y);
      const m = search(f, p.p0, HALF0, q.x + roughX, q.y + roughY, 3);
      if (m && m.cost < GOOD_COST) { P.push({ x: p.x, y: p.y }); Q.push({ x: m.x, y: m.y }); }
    }
    if (P.length < 5) return null;
    const F = fit(P, Q);
    if (F.inliers < 5) return null;
    return { T: F.T, inliers: F.inliers, n: ref.patches.length };
  }

  /** Call often (10–30 times a second) while the camera is live. */
  update(video) {
    if (!this.home) return;
    const f = this.grab(video);
    if (!f) return;
    if (f.w !== this.size.w || f.h !== this.size.h) return this.markLost(); // phone was turned sideways
    const f1 = downsample(f);
    this.frame++;
    const lostTries = () => [[1, 0], OTHERS[this.lostFrames % OTHERS.length]];
    let r = null;

    // A) Now and then (and whenever lost) look for the original photo itself. When it's found,
    //    any small errors that built up are wiped out, and after losing track this is how we
    //    find your stuff again.
    if (this.cur !== this.home && (this.lost || this.frame % 6 === 0)) {
      const total = compose(this.T, this.base);
      const pred = this.lost ? (this.lostFrames % 2 ? ID() : this.lastGood) : total;
      const near = this.lost || (Math.abs(zoomOf(total) - 1) < 0.3 && Math.abs(turnOf(total)) < 0.25);
      if (near) {
        const h = this.match(this.home, pred, f, f1, this.lost ? 14 : 5, this.lost ? lostTries() : [[1, 0]]);
        if (h && h.inliers >= Math.max(6, h.n * 0.5)) {
          this.cur = this.home;
          this.base = ID();
          this.T = h.T;
          r = h;
        }
      }
    }

    // B) Normal case: follow the frame we're comparing against.
    if (!r) {
      r = this.match(this.cur, this.T, f, f1, this.lost ? 14 : 8, this.lost ? lostTries() : [[1, 0]]);
      if (r) this.T = r.T;
    }
    this.debug = { inliers: r?.inliers ?? 0, patches: r?.n ?? this.cur.patches.length, home: this.cur === this.home };
    if (!r) return this.markLost();
    this.lost = false;
    this.lostFrames = 0;

    // C) Moved a lot from the frame we compare against? Compare against this frame from now on,
    //    so tracking keeps working over long pans and big zooms. Only when we're sure of the match.
    const far = Math.abs(zoomOf(r.T) - 1) > 0.12 || Math.abs(turnOf(r.T)) > 0.12 ||
      Math.hypot(r.T.tx, r.T.ty) > f.w * 0.22 || r.inliers < r.n * 0.6;
    if (far && r.inliers >= 8) {
      this.base = compose(this.T, this.base);
      this.cur = this.makeRef(f);
      this.T = ID();
    }

    // Smooth what's shown so tags don't jitter.
    const target = compose(this.T, this.base);
    this.lastGood = target;
    const mix = (k) => this.shown[k] + (target[k] - this.shown[k]) * 0.6;
    this.shown = { a: mix("a"), b: mix("b"), tx: mix("tx"), ty: mix("ty") };
  }

  markLost() {
    this.lost = true;
    this.lostFrames++;
  }

  /** Where a point of the original photo (0..1, 0..1) is now in the live frame (0..1, 0..1). */
  map(nx, ny) {
    if (!this.home) return { x: nx, y: ny };
    const p = apply(this.shown, nx * this.size.w, ny * this.size.h);
    return { x: p.x / this.size.w, y: p.y / this.size.h };
  }
}

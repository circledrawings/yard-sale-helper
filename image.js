// Photo helpers: load, shrink, make thumbnails, and check for blur/darkness.
// Everything here runs on the phone, instantly and for free.

export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't open that photo.")); };
    img.src = url;
  });
}

function drawScaled(img, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(img, 0, 0, w, h);
  return canvas;
}

/** JPEG data URL, longest side <= maxSide. 1568px is the sweet spot for vision models. */
export function toJpegDataUrl(img, maxSide = 1568, quality = 0.85) {
  return drawScaled(img, maxSide).toDataURL("image/jpeg", quality);
}

/** Small square thumbnail cropped from a region (fractions 0..1) of the image. */
export function makeThumb(img, box = null, size = 120) {
  const W = img.naturalWidth, H = img.naturalHeight;
  let sx = 0, sy = 0, sw = W, sh = H;
  if (box && box.w > 0.02 && box.h > 0.02) {
    sx = clamp(box.x, 0, 1) * W;
    sy = clamp(box.y, 0, 1) * H;
    sw = clamp(box.w, 0.02, 1) * W;
    sh = clamp(box.h, 0.02, 1) * H;
    // Pad a little, since AI locations are approximate.
    const pad = 0.12;
    sx -= sw * pad; sy -= sh * pad; sw *= 1 + 2 * pad; sh *= 1 + 2 * pad;
  }
  // Make it square around the center.
  const side = Math.max(sw, sh);
  const cx = sx + sw / 2, cy = sy + sh / 2;
  sx = clamp(cx - side / 2, 0, Math.max(0, W - side));
  sy = clamp(cy - side / 2, 0, Math.max(0, H - side));
  const s = Math.min(side, W, H);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  canvas.getContext("2d").drawImage(img, sx, sy, s, s, 0, 0, size, size);
  return canvas.toDataURL("image/jpeg", 0.7);
}

/**
 * Quick quality check.
 * Sharpness = variance of the Laplacian on a small grayscale copy (low = blurry).
 * Brightness = average gray level 0..255 (low = too dark).
 */
export function checkQuality(img) {
  const canvas = drawScaled(img, 500);
  const { width: w, height: h } = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    gray[p] = g;
    sum += g;
  }
  const brightness = sum / (w * h);

  let n = 0, mean = 0, m2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = gray[i - w] + gray[i + w] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      n++;
      const d = lap - mean;
      mean += d / n;
      m2 += d * (lap - mean);
    }
  }
  const sharpness = n > 1 ? m2 / (n - 1) : 0;

  const problems = [];
  if (sharpness < 40) problems.push("blurry");
  if (brightness < 55) problems.push("dark");
  return { sharpness: Math.round(sharpness), brightness: Math.round(brightness), problems };
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

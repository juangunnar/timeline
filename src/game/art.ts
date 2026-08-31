import type { CardDef } from "./types";

export const DISPLAY = `"Cinzel", Georgia, serif`;
export const BODY = `"Alegreya", Georgia, serif`;

export const INK = "#2a1a10";
export const PARCH_A = "#f2e3ba";
export const PARCH_B = "#e2cc98";
export const GOLD = "#c8a24e";
export const GOLD_HI = "#e9cf8a";

export function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x - s, y);
  ctx.closePath();
}

export function heart(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.9);
  ctx.bezierCurveTo(x - s * 1.15, y + s * 0.15, x - s * 1.05, y - s * 0.75, x - s * 0.45, y - s * 0.75);
  ctx.bezierCurveTo(x - s * 0.1, y - s * 0.75, x, y - s * 0.45, x, y - s * 0.25);
  ctx.bezierCurveTo(x, y - s * 0.45, x + s * 0.1, y - s * 0.75, x + s * 0.45, y - s * 0.75);
  ctx.bezierCurveTo(x + s * 1.05, y - s * 0.75, x + s * 1.15, y + s * 0.15, x, y + s * 0.9);
  ctx.closePath();
}

/* ---------- texturas cacheadas ---------- */

let noiseCanvas: HTMLCanvasElement | null = null;
export function getNoise(): HTMLCanvasElement {
  if (noiseCanvas) return noiseCanvas;
  const c = document.createElement("canvas");
  c.width = c.height = 160;
  const g = c.getContext("2d")!;
  const img = g.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = Math.random() * 22;
  }
  g.putImageData(img, 0, 0);
  noiseCanvas = c;
  return c;
}

/* ---------- icono pixel-art ---------- */

const iconCache = new Map<string, HTMLCanvasElement>();

export function drawPixelIcon(
  ctx: CanvasRenderingContext2D,
  def: CardDef,
  cx: number,
  cy: number,
  maxW: number,
  maxH: number,
  alpha = 1
) {
  const cell = Math.max(1, Math.min(maxW / 16, maxH / 12));
  const key = def.id + ":" + Math.round(cell * 2);
  let c = iconCache.get(key);
  if (!c) {
    c = document.createElement("canvas");
    const pad = 1;
    c.width = Math.ceil(16 * cell) + pad * 2;
    c.height = Math.ceil(12 * cell) + pad * 2;
    const g = c.getContext("2d")!;
    for (let row = 0; row < 12; row++) {
      const line = def.art[row] ?? "";
      for (let col = 0; col < 16; col++) {
        const ch = line[col];
        if (!ch || ch === ".") continue;
        const color = def.pal[ch];
        if (!color) continue;
        g.fillStyle = color;
        g.fillRect(pad + col * cell, pad + row * cell, cell + 0.6, cell + 0.6);
      }
    }
    iconCache.set(key, c);
  }
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = ctx.globalAlpha * alpha;
  ctx.drawImage(c, cx - c.width / 2, cy - c.height / 2);
  ctx.restore();
}

/* ---------- ficha de museo (anverso) ---------- */

export interface FaceOpts {
  year?: string | null;
  yearT?: number; // 0..1 animación de sello
  ghost?: boolean;
  glow?: number;
  artAlpha?: number;
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  family: string,
  weight: number,
  maxW: number,
  maxSize: number,
  minSize: number
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size.toFixed(1)}px ${family}`;
    if (ctx.measureText(text).width <= maxW) return size;
    size -= 0.5;
  }
  return minSize;
}

export function drawCardFace(
  ctx: CanvasRenderingContext2D,
  def: CardDef,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: FaceOpts = {}
) {
  ctx.save();
  const ghost = !!opts.ghost;

  if (opts.glow && opts.glow > 0.01) {
    ctx.shadowColor = "rgba(232,195,62," + (0.85 * opts.glow).toFixed(3) + ")";
    ctx.shadowBlur = w * 0.22 * opts.glow;
  }

  // base pergamino
  rr(ctx, x, y, w, h, w * 0.055);
  if (ghost) {
    ctx.fillStyle = "rgba(226,204,152,0.10)";
    ctx.fill();
    ctx.setLineDash([w * 0.04, w * 0.03]);
    ctx.strokeStyle = "rgba(232,195,62,0.9)";
    ctx.lineWidth = Math.max(1.2, w * 0.016);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, PARCH_A);
    g.addColorStop(0.55, "#ecd9aa");
    g.addColorStop(1, PARCH_B);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(1.4, w * 0.02);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";

  const inset = w * 0.065;
  const ix = x + inset;
  const iy = y + inset;
  const iw = w - inset * 2;
  const ih = h - inset * 2;

  if (!ghost) {
    // doble marco + florituras de esquina
    ctx.strokeStyle = "rgba(42,26,16,0.5)";
    ctx.lineWidth = 1;
    rr(ctx, ix, iy, iw, ih, w * 0.03);
    ctx.stroke();
    const t = w * 0.055;
    ctx.strokeStyle = def.accent;
    ctx.lineWidth = Math.max(1.2, w * 0.014);
    const corners: Array<[number, number, number, number]> = [
      [ix, iy, 1, 1],
      [ix + iw, iy, -1, 1],
      [ix, iy + ih, 1, -1],
      [ix + iw, iy + ih, -1, -1],
    ];
    for (const [cx2, cy2, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx2 + sx * t, cy2);
      ctx.lineTo(cx2, cy2);
      ctx.lineTo(cx2, cy2 + sy * t);
      ctx.stroke();
    }
  }

  // ventana de ilustración
  const winH = ih * (opts.year ? 0.44 : 0.52);
  const winW = iw;
  const wy = iy + ih * 0.02;
  rr(ctx, ix, wy, winW, winH, w * 0.03);
  if (ghost) {
    ctx.fillStyle = "rgba(36,21,9,0.18)";
    ctx.fill();
  } else {
    const bg = ctx.createLinearGradient(ix, wy, ix, wy + winH);
    bg.addColorStop(0, "#3a2412");
    bg.addColorStop(1, "#241509");
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = "rgba(200,162,78,0.55)";
    ctx.lineWidth = 1;
    rr(ctx, ix + 2, wy + 2, winW - 4, winH - 4, w * 0.024);
    ctx.stroke();
  }
  drawPixelIcon(ctx, def, ix + winW / 2, wy + winH / 2 + winH * 0.02, winW * 0.82, winH * 0.86, opts.artAlpha ?? 1);

  // nombre
  const nameTop = wy + winH + ih * 0.075;
  const maxNameW = iw * 0.94;
  const ns = fitFont(ctx, def.name.toUpperCase(), DISPLAY, 800, maxNameW, ih * 0.135, ih * 0.07);
  ctx.font = `800 ${ns}px ${DISPLAY}`;
  ctx.fillStyle = ghost ? "rgba(233,207,138,0.9)" : INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  let lines = [def.name.toUpperCase()];
  if (ctx.measureText(lines[0]).width > maxNameW) {
    const words = def.name.toUpperCase().split(" ");
    lines = [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")];
    const ns2 = fitFont(ctx, lines[0].length > lines[1].length ? lines[0] : lines[1], DISPLAY, 800, maxNameW, ih * 0.1, ih * 0.055);
    ctx.font = `800 ${ns2}px ${DISPLAY}`;
  }
  const lh = ctx.measureText("A").width * 0.42;
  const baseY = nameTop + ((lines.length - 1) * lh) / 2 + lh / 2;
  lines.forEach((ln, i) => ctx.fillText(ln, x + w / 2, baseY + i * lh));

  // divisor
  const divY = nameTop + lines.length * lh + ih * 0.035;
  if (divY < iy + ih - ih * 0.16) {
    ctx.strokeStyle = ghost ? "rgba(233,207,138,0.4)" : "rgba(42,26,16,0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.24, divY);
    ctx.lineTo(x + w * 0.76, divY);
    ctx.stroke();
    ctx.fillStyle = ghost ? "rgba(233,207,138,0.6)" : def.accent;
    diamond(ctx, x + w / 2, divY, w * 0.022);
    ctx.fill();

    // categoría
    const cs = Math.max(6, ih * 0.078);
    ctx.font = `italic 500 ${cs}px ${BODY}`;
    ctx.fillStyle = ghost ? "rgba(233,207,138,0.65)" : "rgba(107,76,42,0.95)";
    ctx.fillText(def.category, x + w / 2, divY + ih * 0.085);
  }

  // año revelado (sello)
  if (opts.year) {
    const t = Math.min(1, opts.yearT ?? 1);
    const ease = 1 - Math.pow(1 - t, 3);
    ctx.save();
    ctx.globalAlpha = ease * (ghost ? 1 : 0.98);
    const py = iy + ih * 0.87;
    const pw = iw * 0.74;
    const ph = ih * 0.135;
    const scale = 1.5 - 0.5 * ease;
    ctx.translate(x + w / 2, py);
    ctx.scale(scale, scale);
    rr(ctx, -pw / 2, -ph / 2, pw, ph, ph * 0.3);
    ctx.fillStyle = ghost ? "rgba(36,21,9,0.75)" : "#33200f";
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 1;
    ctx.stroke();
    const fs = fitFont(ctx, opts.year, DISPLAY, 800, pw * 0.9, ph * 0.62, 6);
    ctx.font = `800 ${fs}px ${DISPLAY}`;
    ctx.fillStyle = GOLD_HI;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.year, 0, ph * 0.04);
    ctx.restore();
  }

  ctx.restore();
}

/* ---------- reverso (mazo) ---------- */

export function drawCardBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.save();
  rr(ctx, x, y, w, h, w * 0.055);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, "#3a2313");
  g.addColorStop(0.5, "#2c1a0d");
  g.addColorStop(1, "#241509");
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.2, w * 0.02);
  ctx.stroke();
  const inset = w * 0.09;
  ctx.strokeStyle = "rgba(200,162,78,0.6)";
  ctx.lineWidth = 1;
  rr(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, w * 0.03);
  ctx.stroke();
  ctx.strokeStyle = "rgba(200,162,78,0.85)";
  ctx.lineWidth = Math.max(1.2, w * 0.016);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const s = Math.min(w, h) * 0.22;
  diamond(ctx, cx, cy, s);
  ctx.stroke();
  ctx.font = `800 ${Math.round(w * 0.16)}px ${DISPLAY}`;
  ctx.fillStyle = GOLD;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("LT", cx, cy + w * 0.01);
  ctx.restore();
}

/* ---------- botón ---------- */

export function drawButton(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  hover: boolean,
  primary = true
) {
  ctx.save();
  const r = h * 0.32;
  rr(ctx, x, y, w, h, r);
  if (primary) {
    const g = ctx.createLinearGradient(x, y, x, y + h);
    if (hover) {
      g.addColorStop(0, "#f0d795");
      g.addColorStop(0.5, "#dcb863");
      g.addColorStop(1, "#b98e3a");
    } else {
      g.addColorStop(0, "#e2c276");
      g.addColorStop(0.5, "#c8a24e");
      g.addColorStop(1, "#9c7633");
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "#4a2f14";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,244,210,0.65)";
    ctx.lineWidth = 1;
    rr(ctx, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(2, r - 3));
    ctx.stroke();
  } else {
    ctx.fillStyle = hover ? "rgba(226,204,152,0.16)" : "rgba(226,204,152,0.08)";
    ctx.fill();
    ctx.strokeStyle = hover ? "rgba(233,207,138,0.9)" : "rgba(200,162,78,0.55)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  const fs = fitFont(ctx, label, DISPLAY, 800, w * 0.86, h * 0.42, 10);
  ctx.font = `800 ${fs}px ${DISPLAY}`;
  ctx.fillStyle = primary ? "#2a1a10" : "#e9cf8a";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x + w / 2, y + h / 2 + h * 0.03);
  ctx.restore();
}

/* ---------- ornamento horizontal ---------- */

export function drawOrnament(ctx: CanvasRenderingContext2D, cx: number, y: number, width: number, color = "rgba(200,162,78,0.8)") {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.2;
  const half = width / 2;
  ctx.beginPath();
  ctx.moveTo(cx - half, y);
  ctx.lineTo(cx - width * 0.08, y);
  ctx.moveTo(cx + width * 0.08, y);
  ctx.lineTo(cx + half, y);
  ctx.stroke();
  diamond(ctx, cx, y, 4.5);
  ctx.fill();
  diamond(ctx, cx - width * 0.055, y, 2.2);
  ctx.fill();
  diamond(ctx, cx + width * 0.055, y, 2.2);
  ctx.fill();
  ctx.restore();
}

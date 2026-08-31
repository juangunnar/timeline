import { CARD_LIBRARY, formatYear } from "./data";
import { Sfx } from "./audio";
import type { CardDef, FloatText, HandCard, Particle, Phase, TimelineCard } from "./types";
import {
  BODY,
  DISPLAY,
  GOLD,
  INK,
  diamond,
  drawButton,
  drawCardBack,
  drawCardFace,
  drawOrnament,
  getNoise,
  heart,
  rr,
} from "./art";

const PLACEMENTS = 10;
const MAX_LIVES = 3;
const PTS_OK = 100;
const PTS_FAIL = 50;
const RECORD_KEY = "linea-del-tiempo-record";

type AnimKind = "deal" | "idle" | "drag" | "back" | "shake" | "discard" | "insert";

interface HandAnim {
  kind: AnimKind;
  t: number;
  dur: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

interface Hand extends HandCard {
  anim: HandAnim;
  rot: number;
  fade: number;
  pendingDiscard?: boolean;
}

interface Banner {
  ok: boolean;
  title: string;
  sub: string;
  t: number;
  dur: number;
}

interface Region {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function easeOut(t: number) {
  return 1 - Math.pow(1 - t, 3);
}
function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Game {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sfx = new Sfx();
  private raf = 0;
  private last = 0;
  private destroyed = false;

  private W = 0;
  private H = 0;
  private s = 1;
  private at = 0; // reloj ambiental (siempre corre)
  private t = 0; // reloj de partida (solo jugando, sin pausa)

  private phase: Phase = "menu";
  private paused = false;
  private endWin = false;

  // partida
  private deck: CardDef[] = [];
  private timeline: TimelineCard[] = [];
  private hand: Hand | null = null;
  private score = 0;
  private displayScore = 0;
  private lives = MAX_LIVES;
  private streak = 0;
  private bestStreak = 0;
  private correctCount = 0;
  private placementsUsed = 0;
  private best = 0;
  private newRecord = false;

  // temporizadores de juego
  private nextCardAt: number | null = null;
  private endAt: number | null = null;
  private busy = false;

  // inserción
  private openGap = -1; // hueco resaltado (-1 ninguno)
  private frozenGap = -1; // hueco congelado durante resolución
  private openAmt = 0; // apertura animada
  private ghost: { def: CardDef; slot: number; t: number; until: number } | null = null;

  // entrada
  private mx = -999;
  private my = -999;
  private dragging = false;
  private selected = false;
  private downX = 0;
  private downY = 0;
  private downT = 0;
  private regions: Region[] = [];

  // efectos
  private particles: Particle[] = [];
  private floats: FloatText[] = [];
  private banner: Banner | null = null;
  private shake = 0;
  private flash = 0;
  private redFlash = 0;
  private streakFlash = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D no disponible");
    this.ctx = ctx;
    try {
      this.best = parseInt(localStorage.getItem(RECORD_KEY) ?? "0", 10) || 0;
    } catch {
      this.best = 0;
    }
    if (document.fonts) {
      void document.fonts.load(`900 80px ${DISPLAY}`);
      void document.fonts.load(`italic 500 20px ${BODY}`);
    }
    this.resize();
    this.seedDust();
    window.addEventListener("resize", this.onResize);
    canvas.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    canvas.addEventListener("pointercancel", this.onCancel);
    window.addEventListener("keydown", this.onKey);
    this.raf = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    this.canvas.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("pointercancel", this.onCancel);
    window.removeEventListener("keydown", this.onKey);
  }

  /* ------------------------------------------------- layout */

  private onResize = () => this.resize();

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.s = clamp(Math.min(this.W / 1280, this.H / 820), 0.55, 1.12);
  }

  private get hudH() {
    return 62 * this.s + 10;
  }
  private get lineY() {
    return clamp(this.H * 0.42, this.hudH + 170 * this.s, this.H * 0.5);
  }
  private get handW() {
    return 150 * this.s;
  }
  private get handH() {
    return this.handW * 1.36;
  }
  private get pedX() {
    return this.W / 2;
  }
  private get pedY() {
    return this.H - this.handH / 2 - 62 * this.s;
  }
  private get deckPos() {
    return { x: 84 * this.s, y: this.H - 120 * this.s };
  }
  private get discardPos() {
    return { x: this.W - 84 * this.s, y: this.H - 120 * this.s };
  }

  private tlMetrics() {
    const n = this.timeline.length;
    const maxCardW = 92 * this.s;
    const margin = 56 * this.s;
    const avail = this.W - margin * 2;
    const spacing = n > 1 ? Math.min(avail / (n - 1), 152 * this.s) : 132 * this.s;
    const cardW = Math.min(maxCardW, spacing * 0.86);
    const cardH = cardW * 1.34;
    return { n, spacing, cardW, cardH };
  }

  private targets() {
    const { n, cardH } = this.tlMetrics();
    const open = this.frozenGap >= 0 ? this.frozenGap : this.openGap;
    // al abrir un hueco, el resto de intervalos se comprimen para que
    // la secuencia siempre quepa en pantalla
    const margin = 56 * this.s;
    const usable = this.W - margin * 2;
    const rawSpacing = n > 1 ? Math.min(usable / (n - 1), 152 * this.s) : 132 * this.s;
    const spacing =
      n > 1
        ? Math.min((usable - (open >= 0 ? this.openAmt * 0.85 : 0)) / (n - 1), rawSpacing)
        : rawSpacing;
    const cardW = Math.min(92 * this.s, spacing * 0.86);
    const total = (n - 1) * spacing + (n > 0 ? this.openAmt : 0);
    const startX = this.W / 2 - total / 2;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      xs.push(startX + i * spacing + (i >= open && open >= 0 ? this.openAmt : 0));
    }
    return { xs, spacing, cardW, cardH, startX, open };
  }

  private slotX(i: number) {
    const { spacing, startX } = this.targets();
    return startX + i * spacing + this.openAmt / 2;
  }
  private gapX(i: number) {
    const { xs, spacing } = this.targets();
    const n = xs.length;
    if (n === 0) return this.W / 2;
    if (i <= 0) return xs[0] - spacing;
    if (i >= n) return xs[n - 1] + spacing;
    return (xs[i - 1] + xs[i]) / 2;
  }
  private cardCenterY(cardH: number) {
    return this.lineY - 30 * this.s - cardH / 2;
  }

  /* ------------------------------------------------- flujo de partida */

  private startRun() {
    this.deck = shuffle(CARD_LIBRARY).slice(0, PLACEMENTS + 1);
    const seed = this.deck.pop()!;
    this.timeline = [{ def: seed, x: this.W / 2, born: this.t, revealed: true }];
    this.hand = null;
    this.score = 0;
    this.displayScore = 0;
    this.lives = MAX_LIVES;
    this.streak = 0;
    this.bestStreak = 0;
    this.correctCount = 0;
    this.placementsUsed = 0;
    this.newRecord = false;
    this.ghost = null;
    this.banner = null;
    this.insertQueue = null;
    this.busy = true;
    this.paused = false;
    this.openGap = -1;
    this.frozenGap = -1;
    this.openAmt = 0;
    this.floats = [];
    this.nextCardAt = this.t + 0.5;
    this.endAt = null;
    this.phase = "playing";
  }

  private dealNext() {
    if (this.placementsUsed >= PLACEMENTS) {
      this.endGame(true);
      return;
    }
    const def = this.deck.pop()!;
    const dp = this.deckPos;
    this.hand = {
      def,
      x: dp.x,
      y: dp.y - 40 * this.s,
      vx: 0,
      vy: 0,
      scale: 1,
      t: 0,
      rot: 0,
      fade: 1,
      anim: { kind: "deal", t: 0, dur: 0.55, sx: dp.x, sy: dp.y - 40 * this.s, tx: this.pedX, ty: this.pedY },
    };
    this.selected = false;
    this.dragging = false;
    this.busy = false;
    this.sfx.deal();
  }

  private endGame(win: boolean) {
    this.phase = "end";
    this.endWin = win;
    this.hand = null;
    this.busy = true;
    this.dragging = false;
    this.selected = false;
    this.frozenGap = -1;
    this.openGap = -1;
    if (this.score > this.best) {
      this.best = this.score;
      this.newRecord = this.score > 0;
      try {
        localStorage.setItem(RECORD_KEY, String(this.best));
      } catch {
        /* sin almacenamiento */
      }
    }
    if (win) {
      this.sfx.win();
      for (let i = 0; i < 3; i++) {
        this.burst(this.W * (0.25 + i * 0.25), this.H * 0.3, "#e9cf8a", 26, "spark", 240);
      }
    } else {
      this.sfx.lose();
    }
  }

  private resolve(slot: number) {
    if (!this.hand || this.busy) return;
    const def = this.hand.def;
    const n = this.timeline.length;
    const correct =
      (slot === 0 || def.year > this.timeline[slot - 1].def.year) &&
      (slot === n || def.year < this.timeline[slot].def.year);

    this.busy = true;
    this.dragging = false;
    this.selected = false;
    this.placementsUsed++;
    this.frozenGap = slot;

    const { cardH } = this.tlMetrics();
    const tx = this.slotX(slot);
    const ty = this.cardCenterY(cardH);

    if (correct) {
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      const bonus = Math.min(this.streak - 1, 3) * 50;
      this.score += PTS_OK + bonus;
      this.correctCount++;
      this.streakFlash = 1;
      this.flash = 1;
      this.sfx.correct(this.streak);
      const h = this.hand;
      h.anim = { kind: "insert", t: 0, dur: 0.22, sx: h.x, sy: h.y, tx, ty };
      this.insertQueue = { hand: h, slot };
      this.banner = {
        ok: true,
        title: "¡CORRECTO!",
        sub: `${def.name} · ${formatYear(def.year)}`,
        t: 0,
        dur: 1.15,
      };
      this.floats.push({ x: tx, y: ty - 40 * this.s, text: `+${PTS_OK}`, life: 1.3, maxLife: 1.3, color: "#e9cf8a", big: true });
      if (bonus > 0) {
        this.floats.push({
          x: tx,
          y: ty - 78 * this.s,
          text: `RACHA ×${this.streak}  +${bonus}`,
          life: 1.6,
          maxLife: 1.6,
          color: GOLD,
        });
      }
      this.burst(tx, ty, "#e9cf8a", 22, "spark", 200);
      this.nextCardAt = this.t + 0.95;
    } else {
      this.streak = 0;
      this.score = Math.max(0, this.score - PTS_FAIL);
      this.lives--;
      this.shake = 1;
      this.redFlash = 1;
      this.sfx.wrong();
      this.sfx.life();

      const cs = this.timeline.filter((c) => c.def.year < def.year).length;
      this.ghost = { def, slot: cs, t: 0, until: 2.5 };
      const hint = this.buildHint(def, cs);
      this.banner = { ok: false, title: "INCORRECTO", sub: hint, t: 0, dur: 2.5 };
      this.floats.push({ x: this.hand.x, y: this.hand.y - 30 * this.s, text: `-${PTS_FAIL}`, life: 1.2, maxLife: 1.2, color: "#d4694a", big: true });
      this.burst(this.hand.x, this.hand.y, "#5c2c1c", 12, "ink", 120);

      const h = this.hand;
      h.anim = { kind: "shake", t: 0, dur: 0.5, sx: h.x, sy: h.y, tx: h.x, ty: h.y };
      h.pendingDiscard = true;
      this.frozenGap = -1;

      if (this.lives <= 0) {
        this.endAt = this.t + 2.6;
      } else {
        this.nextCardAt = this.t + 2.6;
      }
    }
  }

  private insertQueue: { hand: Hand; slot: number } | null = null;

  private buildHint(def: CardDef, cs: number): string {
    const left = this.timeline[cs - 1];
    const right = this.timeline[cs];
    const y = formatYear(def.year);
    if (left && right)
      return `${def.name} (${y}) iba entre ${left.def.name} (${formatYear(left.def.year)}) y ${right.def.name} (${formatYear(right.def.year)}).`;
    if (right) return `${def.name} (${y}) es anterior a ${right.def.name} (${formatYear(right.def.year)}): iba antes.`;
    if (left) return `${def.name} (${y}) es posterior a ${left.def.name} (${formatYear(left.def.year)}): iba después.`;
    return "";
  }

  /* ------------------------------------------------- entrada */

  private region(id: string, x: number, y: number, w: number, h: number) {
    this.regions.push({ id, x, y, w, h });
  }
  private hitRegion(px: number, py: number): string | null {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r.id;
    }
    return null;
  }

  private overHand(px: number, py: number): boolean {
    if (!this.hand || this.hand.anim.kind === "insert" || this.hand.anim.kind === "discard") return false;
    const w = this.handW * 1.1;
    const h = this.handH * 1.1;
    return Math.abs(px - this.hand.x) < w / 2 && Math.abs(py - this.hand.y) < h / 2;
  }

  private inBand(py: number): boolean {
    const { cardH } = this.tlMetrics();
    return py > this.lineY - cardH * 2.3 && py < this.lineY + 110 * this.s;
  }

  private nearestGap(px: number): number {
    const n = this.timeline.length;
    let bestI = -1;
    let bestD = Infinity;
    for (let i = 0; i <= n; i++) {
      const d = Math.abs(px - this.gapX(i));
      if (d < bestD) {
        bestD = d;
        bestI = i;
      }
    }
    return bestI;
  }

  private returnHandToPedestal() {
    if (!this.hand) return;
    this.hand.anim = { kind: "back", t: 0, dur: 0.28, sx: this.hand.x, sy: this.hand.y, tx: this.pedX, ty: this.pedY };
    this.dragging = false;
    this.openGap = -1;
  }

  private onDown = (e: PointerEvent) => {
    this.sfx.ensure();
    this.mx = e.clientX;
    this.my = e.clientY;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downT = this.at;

    // un segundo puntero mientras se arrastra: se ignora
    if (this.dragging) return;

    const btn = this.hitRegion(this.mx, this.my);
    if (btn) {
      this.handleButton(btn);
      return;
    }

    if (this.phase !== "playing" || this.paused || this.busy) return;

    // modo clic-para-colocar: carta ya seleccionada y clic sobre la línea
    if (this.selected && this.hand && this.inBand(this.my)) {
      const gap = this.nearestGap(this.mx);
      if (gap >= 0) {
        this.sfx.drop();
        this.resolve(gap);
      }
      return;
    }

    if (this.hand && (this.hand.anim.kind === "idle" || this.hand.anim.kind === "deal") && this.overHand(this.mx, this.my)) {
      this.dragging = true;
      this.selected = false;
      this.hand.anim = { kind: "drag", t: 0, dur: 99, sx: this.hand.x, sy: this.hand.y, tx: this.hand.x, ty: this.hand.y };
      this.sfx.pickup();
      e.preventDefault();
    } else if (this.selected) {
      this.selected = false; // cancelar selección al tocar otro sitio
    }
  };

  private onMove = (e: PointerEvent) => {
    this.mx = e.clientX;
    this.my = e.clientY;
  };

  private onUp = (e: PointerEvent) => {
    this.mx = e.clientX;
    this.my = e.clientY;
    if (this.paused && this.dragging) {
      this.returnHandToPedestal();
      return;
    }
    if (!this.dragging || !this.hand) {
      this.dragging = false;
      return;
    }
    this.dragging = false;
    const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    const quick = this.at - this.downT < 0.25;

    // un toque rápido sin arrastre = seleccionar carta (modo clic)
    if (moved < 7 && quick) {
      this.hand.anim = { kind: "idle", t: 0, dur: 99, sx: 0, sy: 0, tx: 0, ty: 0 };
      this.selected = true;
      this.sfx.ui();
      return;
    }

    if (this.inBand(this.my)) {
      const gap = this.nearestGap(this.mx);
      this.sfx.drop();
      this.resolve(gap);
    } else {
      // soltar fuera de la línea: la carta vuelve al atril
      this.returnHandToPedestal();
    }
  };

  private onCancel = () => {
    if (this.dragging) this.returnHandToPedestal();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.code === "KeyM") {
      this.sfx.muted = !this.sfx.muted;
      return;
    }
    if (e.code === "KeyP" || e.code === "Escape") {
      if (this.phase === "playing") {
        this.paused = !this.paused;
        this.sfx.ui();
      }
      return;
    }
    if (e.code === "Enter" || e.code === "Space") {
      if (this.phase === "menu") this.toRules();
      else if (this.phase === "rules") this.begin();
      else if (this.phase === "end") this.begin();
    }
  };

  private handleButton(id: string) {
    this.sfx.ui();
    switch (id) {
      case "menu-comenzar":
        this.toRules();
        break;
      case "rules-jugar":
        this.begin();
        break;
      case "end-restart":
        this.begin();
        break;
      case "end-menu":
      case "pause-menu":
        this.phase = "menu";
        this.paused = false;
        this.hand = null;
        this.banner = null;
        this.ghost = null;
        break;
      case "hud-pause":
        if (this.phase === "playing") this.paused = !this.paused;
        break;
      case "hud-mute":
        this.sfx.muted = !this.sfx.muted;
        break;
      case "pause-resume":
        this.paused = false;
        break;
    }
  }

  private toRules() {
    this.phase = "rules";
  }
  private begin() {
    this.t = 0;
    this.startRun();
  }

  /* ------------------------------------------------- partículas */

  private seedDust() {
    for (let i = 0; i < 26; i++) {
      this.particles.push({
        x: Math.random() * 1600,
        y: Math.random() * 1000,
        vx: (Math.random() - 0.5) * 6,
        vy: -4 - Math.random() * 8,
        life: 1,
        maxLife: 1,
        size: 1 + Math.random() * 2.2,
        color: "#e9cf8a",
        kind: "mote",
        spin: Math.random() * Math.PI,
      });
    }
  }

  private burst(x: number, y: number, color: string, n: number, kind: Particle["kind"], speed: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.25,
        life: 0.7 + Math.random() * 0.6,
        maxLife: 1.3,
        size: 1.5 + Math.random() * 3,
        color,
        kind,
        spin: Math.random() * Math.PI,
      });
    }
  }

  /* ------------------------------------------------- bucle */

  private loop = (now: number) => {
    if (this.destroyed) return;
    const dt = clamp((now - this.last) / 1000, 0.001, 0.05);
    this.last = now;
    this.at += dt;
    if (this.phase === "playing" && !this.paused) this.t += dt;
    this.update(dt);
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private update(dt: number) {
    const playing = this.phase === "playing" && !this.paused;

    // animaciones de la carta de la mano
    if (this.hand && playing) {
      const h = this.hand;
      h.t += dt;
      const a = h.anim;
      a.t += dt;
      switch (a.kind) {
        case "deal": {
          const k = easeOut(clamp(a.t / a.dur, 0, 1));
          h.x = lerp(a.sx, a.tx, k);
          h.y = lerp(a.sy, a.ty, k);
          h.rot = lerp(-0.22, 0, k);
          if (a.t >= a.dur) h.anim = { kind: "idle", t: 0, dur: 99, sx: 0, sy: 0, tx: 0, ty: 0 };
          break;
        }
        case "idle": {
          h.x = this.pedX;
          h.y = this.pedY + Math.sin(this.t * 2.1) * 3.2 * this.s - (this.selected ? 16 * this.s : 0);
          h.rot = 0;
          break;
        }
        case "drag": {
          const prevX = h.x;
          h.x = lerp(h.x, this.mx, clamp(dt * 22, 0, 1));
          h.y = lerp(h.y, this.my - 34 * this.s, clamp(dt * 22, 0, 1));
          h.vx = (h.x - prevX) / Math.max(dt, 0.001);
          h.rot = clamp(h.vx * 0.0011, -0.2, 0.2);
          break;
        }
        case "back": {
          const k = easeOut(clamp(a.t / a.dur, 0, 1));
          h.x = lerp(a.sx, a.tx, k);
          h.y = lerp(a.sy, a.ty, k);
          h.rot = 0;
          if (a.t >= a.dur) h.anim = { kind: "idle", t: 0, dur: 99, sx: 0, sy: 0, tx: 0, ty: 0 };
          break;
        }
        case "shake": {
          const k = clamp(a.t / a.dur, 0, 1);
          h.x = a.sx + Math.sin(a.t * 46) * 9 * this.s * (1 - k);
          h.y = a.sy;
          if (a.t >= a.dur && h.pendingDiscard) {
            h.pendingDiscard = false;
            const dp = this.discardPos;
            h.anim = { kind: "discard", t: 0, dur: 0.42, sx: h.x, sy: h.y, tx: dp.x, ty: dp.y };
          }
          break;
        }
        case "discard": {
          const k = easeOut(clamp(a.t / a.dur, 0, 1));
          h.x = lerp(a.sx, a.tx, k);
          h.y = lerp(a.sy, a.ty, k) - Math.sin(k * Math.PI) * 60 * this.s;
          h.fade = 1 - clamp((a.t / a.dur - 0.55) / 0.45, 0, 1);
          h.rot = lerp(0, 0.3, k);
          if (a.t >= a.dur) this.hand = null;
          break;
        }
        case "insert": {
          const k = easeOut(clamp(a.t / a.dur, 0, 1));
          h.x = lerp(a.sx, a.tx, k);
          h.y = lerp(a.sy, a.ty, k);
          h.rot = lerp(h.rot, 0, k);
          if (a.t >= a.dur && this.insertQueue) {
            const { hand, slot } = this.insertQueue;
            this.timeline.splice(slot, 0, { def: hand.def, x: a.tx, born: this.t, revealed: true });
            this.insertQueue = null;
            this.hand = null;
            this.frozenGap = -1;
            this.burst(a.tx, this.lineY, GOLD, 10, "spark", 140);
          }
          break;
        }
      }
    }

    // hueco abierto
    if (this.phase === "playing" && !this.paused) {
      const active = (this.dragging || this.selected) && this.inBand(this.my);
      const want = this.busy && this.frozenGap >= 0 ? this.frozenGap : active ? this.nearestGap(this.mx) : -1;
      if (want !== this.openGap && want >= 0 && !this.busy) this.sfx.hoverTick();
      this.openGap = want;
      const { cardW } = this.tlMetrics();
      const targetOpen = this.openGap >= 0 ? cardW * 1.12 : 0;
      this.openAmt += (targetOpen - this.openAmt) * clamp(dt * 12, 0, 1);

      // tarjetas de la línea se deslizan hacia su objetivo
      const { xs } = this.targets();
      for (let i = 0; i < this.timeline.length; i++) {
        const c = this.timeline[i];
        c.x += (xs[i] - c.x) * clamp(dt * 11, 0, 1);
      }

      if (this.nextCardAt !== null && this.t >= this.nextCardAt) {
        this.nextCardAt = null;
        this.dealNext();
      }
      if (this.endAt !== null && this.t >= this.endAt) {
        this.endAt = null;
        this.endGame(false);
      }
      if (this.ghost) {
        this.ghost.t += dt;
        if (this.ghost.t > this.ghost.until) this.ghost = null;
      }
    }

    // efectos globales
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.flash = Math.max(0, this.flash - dt * 2.4);
    this.redFlash = Math.max(0, this.redFlash - dt * 1.6);
    this.streakFlash = Math.max(0, this.streakFlash - dt * 2);
    this.displayScore += (this.score - this.displayScore) * clamp(dt * 9, 0, 1);
    if (this.banner) {
      this.banner.t += playing ? dt : 0;
      if (this.banner.t > this.banner.dur) this.banner = null;
    }

    // partículas
    if (!this.paused) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.kind === "mote") {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.spin += dt * 0.4;
          if (p.y < -10 || p.life <= 0) {
            p.x = Math.random() * this.W;
            p.y = this.H + 10;
            p.life = 6 + Math.random() * 8;
            p.maxLife = p.life;
          }
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += (p.kind === "spark" ? 260 : 140) * dt;
        p.vx *= 1 - dt * 1.6;
        p.spin += dt * 6;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
      for (let i = this.floats.length - 1; i >= 0; i--) {
        const f = this.floats[i];
        f.life -= dt;
        f.y -= 30 * this.s * dt;
        if (f.life <= 0) this.floats.splice(i, 1);
      }
    }
  }

  /* ------------------------------------------------- dibujo */

  private draw() {
    const ctx = this.ctx;
    const { W, H, s } = this;
    this.regions = [];
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    if (this.shake > 0) {
      ctx.translate(Math.sin(this.at * 87) * this.shake * 7 * s, Math.cos(this.at * 71) * this.shake * 4 * s);
    }

    this.drawBackground();

    if (this.phase === "menu") {
      this.drawMenu();
    } else if (this.phase === "rules") {
      this.drawRules();
    } else {
      this.drawPlayfield();
      this.drawHud();
      if (this.paused) this.drawPause();
      if (this.phase === "end") this.drawEnd();
    }

    this.drawParticles();
    ctx.restore();

    // viñeta + flashes (sin sacudida)
    this.drawVignette();
    if (this.flash > 0) {
      ctx.fillStyle = `rgba(233,207,138,${(this.flash * 0.1).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (this.redFlash > 0) {
      const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.85);
      g.addColorStop(0, "rgba(120,30,15,0)");
      g.addColorStop(1, `rgba(120,30,15,${(this.redFlash * 0.4).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    this.updateCursor();
  }

  private drawBackground() {
    const ctx = this.ctx;
    const { W, H } = this;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#2c1a0e");
    g.addColorStop(0.45, "#1f130a");
    g.addColorStop(1, "#140c07");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // anillos de astrolabio
    ctx.save();
    ctx.translate(W / 2, this.lineY);
    ctx.rotate(this.at * 0.03);
    ctx.strokeStyle = "rgba(200,162,78,0.07)";
    ctx.lineWidth = 1.2;
    const R = Math.min(W, H) * 0.3;
    for (const [rad, dash] of [
      [R, [10, 14]],
      [R * 1.28, [4, 10]],
      [R * 1.62, [16, 18]],
    ] as Array<[number, number[]]>) {
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.moveTo(Math.cos(a) * R * 1.56, Math.sin(a) * R * 1.56);
      ctx.lineTo(Math.cos(a) * R * 1.62, Math.sin(a) * R * 1.62);
    }
    ctx.stroke();
    ctx.restore();

    // grano de papel
    ctx.globalAlpha = 0.5;
    const pat = ctx.createPattern(getNoise(), "repeat");
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalAlpha = 1;
  }

  private drawVignette() {
    const ctx = this.ctx;
    const g = ctx.createRadialGradient(this.W / 2, this.H * 0.45, this.H * 0.35, this.W / 2, this.H * 0.5, this.H * 0.95);
    g.addColorStop(0, "rgba(10,5,2,0)");
    g.addColorStop(1, "rgba(8,4,1,0.6)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
  }

  private drawParticles() {
    const ctx = this.ctx;
    for (const p of this.particles) {
      if (p.kind === "mote") {
        const tw = 0.5 + 0.5 * Math.sin(p.spin * 3 + p.x * 0.01);
        ctx.globalAlpha = 0.05 + 0.08 * tw;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc((p.x % (this.W + 20)) - 10, (p.y % (this.H + 20)) - 10, p.size * this.s, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      const k = clamp(p.life / p.maxLife, 0, 1);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      ctx.globalAlpha = k * (p.kind === "ink" ? 0.7 : 0.95);
      if (p.kind === "spark") {
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size, -p.size * 0.35, p.size * 2, p.size * 0.7);
        ctx.fillRect(-p.size * 0.35, -p.size, p.size * 0.7, p.size * 2);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  /* ---------- mundo de juego ---------- */

  private drawPlayfield() {
    const ctx = this.ctx;
    const s = this.s;
    const { xs, spacing, cardW, cardH } = this.targets();
    const lineY = this.lineY;

    // ---- línea temporal ----
    const lineGrad = ctx.createLinearGradient(0, lineY - 2, 0, lineY + 2);
    lineGrad.addColorStop(0, "rgba(233,207,138,0.16)");
    lineGrad.addColorStop(0.5, "rgba(200,162,78,0.85)");
    lineGrad.addColorStop(1, "rgba(122,88,38,0.2)");
    ctx.fillStyle = lineGrad;
    const pad = 30 * s;
    ctx.fillRect(pad, lineY - 1.5, this.W - pad * 2, 3);
    // remates en punta de flecha
    ctx.fillStyle = "rgba(200,162,78,0.85)";
    ctx.beginPath();
    ctx.moveTo(pad - 10 * s, lineY);
    ctx.lineTo(pad + 4 * s, lineY - 6 * s);
    ctx.lineTo(pad + 4 * s, lineY + 6 * s);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(this.W - pad + 10 * s, lineY);
    ctx.lineTo(this.W - pad - 4 * s, lineY - 6 * s);
    ctx.lineTo(this.W - pad - 4 * s, lineY + 6 * s);
    ctx.closePath();
    ctx.fill();

    // marcas menores
    ctx.fillStyle = "rgba(200,162,78,0.25)";
    const step = spacing > 0 ? spacing / 2 : 60 * s;
    if (this.timeline.length > 0) {
      const x0 = xs[0];
      const x1 = xs[xs.length - 1];
      for (let x = x0 - step * 2; x > pad + 16 * s; x -= step) ctx.fillRect(x, lineY - 3 * s, 1, 6 * s);
      for (let x = x1 + step * 2; x < this.W - pad - 16 * s; x += step) ctx.fillRect(x, lineY - 3 * s, 1, 6 * s);
    }

    // ---- indicadores de hueco ----
    const showGaps = this.phase === "playing" && !this.paused && (this.dragging || this.selected) && !this.busy;
    const n = this.timeline.length;
    if (showGaps) {
      for (let i = 0; i <= n; i++) {
        if (i === this.openGap) continue;
        const gx = this.gapX(i);
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = GOLD;
        diamond(ctx, gx, lineY, 4.5 * s);
        ctx.fill();
        ctx.restore();
      }
    }
    if (this.openGap >= 0 && (showGaps || this.frozenGap >= 0)) {
      const gx = this.gapX(this.openGap);
      const cy = this.cardCenterY(cardH);
      ctx.save();
      ctx.strokeStyle = "rgba(233,207,138,0.75)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6 * s, 6 * s]);
      ctx.lineDashOffset = -this.at * 30;
      ctx.beginPath();
      ctx.moveTo(gx, lineY - cardH * 1.12);
      ctx.lineTo(gx, lineY + 26 * s);
      ctx.stroke();
      ctx.setLineDash([]);
      // halo
      const halo = ctx.createRadialGradient(gx, cy, 2, gx, cy, cardW * 0.75);
      halo.addColorStop(0, "rgba(233,207,138,0.22)");
      halo.addColorStop(1, "rgba(233,207,138,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(gx - cardW, cy - cardH * 0.7, cardW * 2, cardH * 1.4);
      // símbolo «+»
      const pulse = 1 + Math.sin(this.at * 7) * 0.12;
      const ps = 9 * s * pulse;
      ctx.fillStyle = "#e9cf8a";
      ctx.beginPath();
      ctx.arc(gx, lineY, 12 * s * pulse, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(36,21,9,0.9)";
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = "#e9cf8a";
      ctx.fillRect(gx - ps * 0.6, lineY - ps * 0.14, ps * 1.2, ps * 0.28);
      ctx.fillRect(gx - ps * 0.14, lineY - ps * 0.6, ps * 0.28, ps * 1.2);
      ctx.restore();
    }

    // ---- tarjetas colocadas ----
    for (const c of this.timeline) {
      const cy = this.cardCenterY(cardH);
      const age = this.t - c.born;
      const glow = clamp(1 - age / 1.1, 0, 1);
      // tallo + nodo
      ctx.strokeStyle = "rgba(200,162,78,0.7)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(c.x, lineY - 3);
      ctx.lineTo(c.x, cy + cardH / 2 + 2);
      ctx.stroke();
      ctx.fillStyle = "#c8a24e";
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(c.x, lineY, 4.6 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // placa del año bajo la línea
      const yr = formatYear(c.def.year);
      const pw = 62 * s;
      const ph = 15 * s;
      const py = lineY + 14 * s;
      const rev = clamp((age - 0.15) / 0.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = rev;
      ctx.translate(c.x, py + ph / 2);
      const sc = 1.4 - 0.4 * rev;
      ctx.scale(sc, sc);
      rr(ctx, -pw / 2, -ph / 2, pw, ph, ph * 0.3);
      ctx.fillStyle = "rgba(43,27,14,0.92)";
      ctx.fill();
      ctx.strokeStyle = "rgba(200,162,78,0.7)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `800 ${9.5 * s}px ${DISPLAY}`;
      ctx.fillStyle = "#e9cf8a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(yr, 0, 0.5);
      ctx.restore();

      const pop = 1 + glow * 0.06 * Math.sin(age * 18);
      ctx.save();
      ctx.translate(c.x, cy);
      ctx.scale(pop, pop);
      drawCardFace(ctx, c.def, -cardW / 2, -cardH / 2, cardW, cardH, { glow });
      ctx.restore();
    }

    // ---- fantasma de posición correcta ----
    if (this.ghost) {
      const gx = this.gapX(this.ghost.slot);
      const cy = this.cardCenterY(cardH);
      const inK = easeOut(clamp(this.ghost.t / 0.35, 0, 1));
      const outK = clamp((this.ghost.until - this.ghost.t) / 0.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.min(inK, outK) * (0.75 + 0.25 * Math.sin(this.ghost.t * 6));
      drawCardFace(ctx, this.ghost.def, gx - cardW / 2, cy - cardH / 2, cardW, cardH, {
        ghost: true,
        year: formatYear(this.ghost.def.year),
        yearT: inK,
      });
      ctx.restore();
    }

    // ---- mazo y descartes ----
    this.drawPile(this.deckPos.x, this.deckPos.y, this.deck.length, "MAZO", true);
    this.drawPile(this.discardPos.x, this.discardPos.y, this.placementsUsed - this.correctCount, "DESCARTES", false);

    // ---- atril + carta actual ----
    if (this.phase === "playing" && !this.paused) {
      this.drawPedestal();
      if (this.hand) this.drawHand();
      this.drawInstruction();
    }

    // ---- banner de resolución ----
    if (this.banner && this.phase === "playing") this.drawBanner();

    // ---- textos flotantes ----
    for (const f of this.floats) {
      const k = clamp(f.life / f.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.font = `800 ${(f.big ? 26 : 17) * this.s}px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(20,12,7,0.8)";
      ctx.fillText(f.text, f.x + 2, f.y + 2);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }
  }

  private drawPile(x: number, y: number, count: number, label: string, isDeck: boolean) {
    const ctx = this.ctx;
    const s = this.s;
    const w = 64 * s;
    const h = w * 1.36;
    ctx.save();
    ctx.translate(x, y);
    if (count > 0) {
      for (let i = Math.min(count, 5) - 1; i >= 0; i--) {
        ctx.save();
        ctx.translate(-i * 2.4 * s, -i * 3 * s);
        ctx.rotate((i % 2 === 0 ? 1 : -1) * 0.02 * i);
        if (isDeck) drawCardBack(ctx, -w / 2, -h / 2, w, h);
        else {
          rr(ctx, -w / 2, -h / 2, w, h, w * 0.06);
          ctx.fillStyle = "#241509";
          ctx.fill();
          ctx.strokeStyle = "rgba(200,162,78,0.5)";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.strokeStyle = "rgba(166,61,42,0.8)";
          ctx.beginPath();
          ctx.moveTo(-w * 0.22, -h * 0.22);
          ctx.lineTo(w * 0.22, h * 0.22);
          ctx.moveTo(w * 0.22, -h * 0.22);
          ctx.lineTo(-w * 0.22, h * 0.22);
          ctx.stroke();
        }
        ctx.restore();
      }
    } else {
      rr(ctx, -w / 2, -h / 2, w, h, w * 0.06);
      ctx.setLineDash([4 * s, 4 * s]);
      ctx.strokeStyle = "rgba(200,162,78,0.3)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.font = `700 ${10 * s}px ${DISPLAY}`;
    ctx.fillStyle = count > 0 ? "rgba(233,207,138,0.85)" : "rgba(233,207,138,0.35)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, h / 2 + 13 * s);
    ctx.font = `800 ${13 * s}px ${DISPLAY}`;
    ctx.fillText(String(count), 0, -h / 2 - 10 * s);
    ctx.restore();
  }

  private drawPedestal() {
    const ctx = this.ctx;
    const s = this.s;
    // sombra del atril
    const g = ctx.createRadialGradient(this.pedX, this.pedY + this.handH * 0.52, 4, this.pedX, this.pedY + this.handH * 0.52, this.handW * 0.95);
    g.addColorStop(0, "rgba(0,0,0,0.5)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(this.pedX - this.handW, this.pedY + this.handH * 0.3, this.handW * 2, this.handH * 0.5);
    // halo cálido pulsante
    const glow = 0.5 + 0.5 * Math.sin(this.at * 2.4);
    const halo = ctx.createRadialGradient(this.pedX, this.pedY, 10, this.pedX, this.pedY, this.handW * 1.15);
    halo.addColorStop(0, `rgba(232,195,62,${(0.05 + glow * 0.05).toFixed(3)})`);
    halo.addColorStop(1, "rgba(232,195,62,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(this.pedX - this.handW * 1.3, this.pedY - this.handH * 0.9, this.handW * 2.6, this.handH * 1.9);
    // etiqueta
    ctx.font = `700 ${11 * s}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(233,207,138,0.75)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("CARTA ACTUAL", this.pedX, this.pedY - this.handH / 2 - 18 * s);
    const lw = 46 * s;
    ctx.strokeStyle = "rgba(200,162,78,0.4)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.pedX - lw * 2.1, this.pedY - this.handH / 2 - 18 * s);
    ctx.lineTo(this.pedX - lw, this.pedY - this.handH / 2 - 18 * s);
    ctx.moveTo(this.pedX + lw, this.pedY - this.handH / 2 - 18 * s);
    ctx.lineTo(this.pedX + lw * 2.1, this.pedY - this.handH / 2 - 18 * s);
    ctx.stroke();
  }

  private drawHand() {
    const ctx = this.ctx;
    const h = this.hand!;
    const drag = h.anim.kind === "drag";
    const w = this.handW * (drag ? 1.06 : 1);
    const hh = this.handH * (drag ? 1.06 : 1);
    ctx.save();
    ctx.globalAlpha = h.fade;
    if (!drag) {
      const g = ctx.createRadialGradient(h.x, h.y + hh * 0.55, 2, h.x, h.y + hh * 0.55, w * 0.8);
      g.addColorStop(0, "rgba(0,0,0,0.4)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(h.x - w, h.y + hh * 0.25, w * 2, hh * 0.6);
    }
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot + (drag ? Math.sin(this.at * 30) * 0.004 : 0));
    drawCardFace(ctx, h.def, -w / 2, -hh / 2, w, hh, {
      glow: this.selected || drag ? 0.55 : 0.12 + 0.1 * Math.sin(this.at * 2.4),
    });
    ctx.restore();
  }

  private drawInstruction() {
    const ctx = this.ctx;
    const s = this.s;
    let text = "¿Cuándo ocurrió esto? Arrastra la carta hasta su lugar en la línea.";
    if (this.dragging) text = "Suéltala entre dos cartas… o en uno de los extremos.";
    else if (this.selected) text = "Carta lista: toca el hueco donde creas que pertenece.";
    else if (this.busy) text = "";
    if (!text) return;
    ctx.font = `italic 500 ${15 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.82)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, this.W / 2, this.H - 24 * s);
  }

  private drawBanner() {
    const ctx = this.ctx;
    const s = this.s;
    const b = this.banner!;
    const inK = easeOut(clamp(b.t / 0.22, 0, 1));
    const outK = clamp((b.dur - b.t) / 0.35, 0, 1);
    const alpha = Math.min(inK, outK);
    const w = Math.min(this.W * 0.86, 620 * s);
    const h = 58 * s;
    const x = this.W / 2 - w / 2;
    const y = this.hudH + 12 * s + (1 - inK) * -14 * s;
    ctx.save();
    ctx.globalAlpha = alpha;
    rr(ctx, x, y, w, h, 8 * s);
    ctx.fillStyle = b.ok ? "rgba(46,32,15,0.94)" : "rgba(46,20,12,0.94)";
    ctx.fill();
    ctx.strokeStyle = b.ok ? "rgba(200,162,78,0.9)" : "rgba(166,61,42,0.95)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // sello lateral
    const seal = 9 * s;
    ctx.fillStyle = b.ok ? "#c8a24e" : "#a63d2a";
    if (b.ok) {
      diamond(ctx, x + 26 * s, y + h / 2, seal);
      ctx.fill();
      ctx.strokeStyle = "#241509";
      ctx.lineWidth = 2.2 * s;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x + 26 * s - seal * 0.42, y + h / 2);
      ctx.lineTo(x + 26 * s - seal * 0.08, y + h / 2 + seal * 0.38);
      ctx.lineTo(x + 26 * s + seal * 0.5, y + h / 2 - seal * 0.4);
      ctx.stroke();
    } else {
      diamond(ctx, x + 26 * s, y + h / 2, seal);
      ctx.fill();
      ctx.strokeStyle = "#f2e2b8";
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(x + 26 * s - seal * 0.45, y + h / 2 - seal * 0.45);
      ctx.lineTo(x + 26 * s + seal * 0.45, y + h / 2 + seal * 0.45);
      ctx.moveTo(x + 26 * s + seal * 0.45, y + h / 2 - seal * 0.45);
      ctx.lineTo(x + 26 * s - seal * 0.45, y + h / 2 + seal * 0.45);
      ctx.stroke();
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${17 * s}px ${DISPLAY}`;
    ctx.fillStyle = b.ok ? "#e9cf8a" : "#e08a6a";
    ctx.fillText(b.title, x + 48 * s, y + h * 0.32);
    ctx.font = `italic 500 ${13.5 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.92)";
    ctx.fillText(b.sub, x + 48 * s, y + h * 0.7, w - 64 * s);
    ctx.restore();
  }

  /* ---------- HUD ---------- */

  private drawHud() {
    const ctx = this.ctx;
    const s = this.s;
    const { W } = this;
    // barra
    const g = ctx.createLinearGradient(0, 0, 0, this.hudH);
    g.addColorStop(0, "rgba(20,12,7,0.96)");
    g.addColorStop(1, "rgba(20,12,7,0.75)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, this.hudH);
    ctx.fillStyle = "rgba(200,162,78,0.5)";
    ctx.fillRect(0, this.hudH - 1, W, 1);

    // título
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${17 * s}px ${DISPLAY}`;
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText("LÍNEA DEL TIEMPO", 22 * s, this.hudH / 2 - 6 * s);
    ctx.font = `italic 500 ${10.5 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(200,162,78,0.75)";
    ctx.fillText("El gabinete de las eras", 22 * s, this.hudH / 2 + 10 * s);

    // bloque derecho
    let x = W - 16 * s;
    const cy = this.hudH / 2;
    const iconSize = 15 * s;
    // botón silencio
    x -= iconSize * 2.1;
    this.drawIconBtn("hud-mute", x, cy - iconSize, iconSize * 2, iconSize * 2, this.sfx.muted ? "muted" : "sound");
    x -= 6 * s + iconSize * 2.1;
    this.drawIconBtn("hud-pause", x, cy - iconSize, iconSize * 2, iconSize * 2, "pause");
    x -= 16 * s;

    // vidas
    const hs = 8.5 * s;
    for (let i = 0; i < MAX_LIVES; i++) {
      const hx = x - i * (hs * 2.6);
      ctx.save();
      if (i < this.lives) {
        ctx.fillStyle = "#a63d2a";
        heart(ctx, hx, cy, hs);
        ctx.fill();
        ctx.strokeStyle = "#e08a6a";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.strokeStyle = "rgba(166,61,42,0.55)";
        ctx.lineWidth = 1.4;
        heart(ctx, hx, cy, hs);
        ctx.stroke();
      }
      ctx.restore();
    }
    x -= MAX_LIVES * (hs * 2.6) + 14 * s;
    this.hudSep(x);
    x -= 10 * s;

    // racha
    const streakTxt = `×${this.streak}`;
    ctx.textAlign = "right";
    ctx.font = `800 ${19 * s * (1 + this.streakFlash * 0.25)}px ${DISPLAY}`;
    ctx.fillStyle = this.streak >= 2 ? "#e9cf8a" : "rgba(233,207,138,0.55)";
    ctx.fillText(streakTxt, x, cy + 7 * s);
    ctx.font = `700 ${8.5 * s}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(200,162,78,0.8)";
    ctx.fillText("RACHA", x, cy - 10 * s);
    ctx.fillStyle = this.streak >= 2 ? "#c8a24e" : "rgba(200,162,78,0.4)";
    diamond(ctx, x - ctx.measureText(streakTxt).width - 12 * s, cy + 6 * s, 4 * s);
    ctx.fill();
    x -= 64 * s;
    this.hudSep(x);
    x -= 10 * s;

    // cartas
    ctx.textAlign = "right";
    ctx.font = `800 ${19 * s}px ${DISPLAY}`;
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText(`${this.placementsUsed}/${PLACEMENTS}`, x, cy + 7 * s);
    ctx.font = `700 ${8.5 * s}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(200,162,78,0.8)";
    ctx.fillText("CARTAS", x, cy - 10 * s);
    x -= 66 * s;
    this.hudSep(x);
    x -= 12 * s;

    // puntos
    ctx.font = `800 ${23 * s}px ${DISPLAY}`;
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText(String(Math.round(this.displayScore)), x, cy + 8 * s);
    ctx.font = `700 ${8.5 * s}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(200,162,78,0.8)";
    ctx.fillText("PUNTOS", x, cy - 10 * s);
  }

  private hudSep(x: number) {
    const ctx = this.ctx;
    ctx.fillStyle = "rgba(200,162,78,0.25)";
    ctx.fillRect(x, this.hudH * 0.24, 1, this.hudH * 0.52);
  }

  private drawIconBtn(id: string, x: number, y: number, w: number, h: number, icon: "pause" | "sound" | "muted") {
    const ctx = this.ctx;
    const hover = this.mx >= x && this.mx <= x + w && this.my >= y && this.my <= y + h;
    this.region(id, x, y, w, h);
    ctx.save();
    rr(ctx, x, y, w, h, 5 * this.s);
    ctx.fillStyle = hover ? "rgba(226,204,152,0.16)" : "rgba(226,204,152,0.06)";
    ctx.fill();
    ctx.strokeStyle = hover ? "rgba(233,207,138,0.9)" : "rgba(200,162,78,0.45)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    const cx = x + w / 2;
    const cy = y + h / 2;
    const u = w * 0.16;
    ctx.fillStyle = ctx.strokeStyle = hover ? "#e9cf8a" : "rgba(233,207,138,0.8)";
    if (icon === "pause") {
      ctx.fillRect(cx - u * 1.1, cy - u * 1.2, u * 0.85, u * 2.4);
      ctx.fillRect(cx + u * 0.25, cy - u * 1.2, u * 0.85, u * 2.4);
    } else {
      ctx.beginPath();
      ctx.moveTo(cx - u * 1.3, cy - u * 0.7);
      ctx.lineTo(cx - u * 0.5, cy - u * 0.7);
      ctx.lineTo(cx + u * 0.3, cy - u * 1.4);
      ctx.lineTo(cx + u * 0.3, cy + u * 1.4);
      ctx.lineTo(cx - u * 0.5, cy + u * 0.7);
      ctx.lineTo(cx - u * 1.3, cy + u * 0.7);
      ctx.closePath();
      ctx.fillStyle = hover ? "#e9cf8a" : "rgba(233,207,138,0.8)";
      ctx.fill();
      if (icon === "muted") {
        ctx.strokeStyle = "#a63d2a";
        ctx.lineWidth = 1.8 * this.s;
        ctx.beginPath();
        ctx.moveTo(cx + u * 0.7, cy - u);
        ctx.lineTo(cx + u * 1.7, cy + u);
        ctx.moveTo(cx + u * 1.7, cy - u);
        ctx.lineTo(cx + u * 0.7, cy + u);
        ctx.stroke();
      } else {
        ctx.strokeStyle = hover ? "#e9cf8a" : "rgba(233,207,138,0.8)";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(cx + u * 0.4, cy, u * 1.1, -0.9, 0.9);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private updateCursor() {
    let cursor = "default";
    if (this.dragging) cursor = "grabbing";
    else if (this.hitRegion(this.mx, this.my)) cursor = "pointer";
    else if (this.phase === "playing" && this.hand && !this.busy && this.overHand(this.mx, this.my)) cursor = "grab";
    this.canvas.style.cursor = cursor;
  }

  /* ---------- pantallas ---------- */

  private drawMenu() {
    const ctx = this.ctx;
    const { W, H, s } = this;

    // fichas de muestra flotando
    const showcase: Array<[string, number]> = [
      ["wheel", -1],
      ["printing", 0],
      ["plane", 1],
    ];
    const cw = 96 * s;
    const ch = cw * 1.36;
    showcase.forEach(([id, i], idx) => {
      const def = CARD_LIBRARY.find((c) => c.id === id)!;
      const bx = W / 2 + i * 138 * s;
      const by = H * 0.615 + Math.sin(this.at * 1.4 + idx * 1.7) * 7 * s;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(i * 0.09 + Math.sin(this.at * 0.9 + idx) * 0.02);
      ctx.globalAlpha = 0.95;
      drawCardFace(ctx, def, -cw / 2, -ch / 2, cw, ch);
      ctx.restore();
    });

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.font = `italic 500 ${17 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(200,162,78,0.9)";
    ctx.fillText("El gabinete de las eras", W / 2, H * 0.165);

    ctx.font = `900 ${Math.min(74 * s, W * 0.062)}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(12,6,3,0.9)";
    ctx.fillText("LÍNEA DEL TIEMPO", W / 2 + 3, H * 0.235 + 3);
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText("LÍNEA DEL TIEMPO", W / 2, H * 0.235);

    drawOrnament(ctx, W / 2, H * 0.295, 300 * s);

    ctx.font = `500 ${19 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.9)";
    ctx.fillText("¿Puedes colocar cada objeto en su momento exacto de la historia?", W / 2, H * 0.35);

    const bw = 250 * s;
    const bh = 56 * s;
    const bx = W / 2 - bw / 2;
    const by = H * 0.79;
    const hover = this.mx >= bx && this.mx <= bx + bw && this.my >= by && this.my <= by + bh;
    drawButton(ctx, "COMENZAR", bx, by, bw, bh, hover);
    this.region("menu-comenzar", bx, by, bw, bh);

    ctx.font = `italic 500 ${13 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(200,162,78,0.65)";
    if (this.best > 0) ctx.fillText(`Mejor puntuación del gabinete: ${this.best}`, W / 2, by + bh + 26 * s);

    ctx.font = `500 ${12 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.45)";
    ctx.fillText("Arrastrar · Ordenar · Sobrevivir      P pausa · M silencio", W / 2, H - 22 * s);
  }

  private drawRules() {
    const ctx = this.ctx;
    const { W, H, s } = this;

    const pw = Math.min(W * 0.9, 680 * s);
    const ph = Math.min(H * 0.78, 560 * s);
    const px = W / 2 - pw / 2;
    const py = H / 2 - ph / 2;
    rr(ctx, px, py, pw, ph, 12 * s);
    ctx.fillStyle = "rgba(26,16,9,0.96)";
    ctx.fill();
    ctx.strokeStyle = "rgba(200,162,78,0.75)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    rr(ctx, px + 8 * s, py + 8 * s, pw - 16 * s, ph - 16 * s, 8 * s);
    ctx.strokeStyle = "rgba(200,162,78,0.3)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${26 * s}px ${DISPLAY}`;
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText("CÓMO SE JUEGA", W / 2, py + 44 * s);
    drawOrnament(ctx, W / 2, py + 66 * s, 220 * s);

    const rows: Array<{ icon: (x: number, y: number) => void; title: string; body: string }> = [
      {
        icon: (ix, iy) => {
          ctx.save();
          ctx.translate(ix, iy);
          drawCardBack(ctx, -14 * s, -18 * s, 28 * s, 38 * s);
          ctx.strokeStyle = "#e9cf8a";
          ctx.lineWidth = 2 * s;
          ctx.beginPath();
          ctx.moveTo(20 * s, 0);
          ctx.lineTo(38 * s, 0);
          ctx.moveTo(32 * s, -6 * s);
          ctx.lineTo(38 * s, 0);
          ctx.lineTo(32 * s, 6 * s);
          ctx.stroke();
          ctx.restore();
        },
        title: "Arrastra la carta",
        body: "Cada ronda recibes una ficha del gabinete. Las fechas están ocultas: solo el nombre y la ilustración.",
      },
      {
        icon: (ix, iy) => {
          ctx.save();
          ctx.translate(ix, iy);
          ctx.fillStyle = "rgba(200,162,78,0.55)";
          ctx.fillRect(-40 * s, 0, 80 * s, 2);
          ctx.fillStyle = "#e9cf8a";
          diamond(ctx, -14 * s, 0, 4 * s);
          ctx.fill();
          diamond(ctx, 14 * s, 0, 4 * s);
          ctx.fill();
          ctx.font = `800 ${16 * s}px ${DISPLAY}`;
          ctx.fillStyle = "#e9cf8a";
          ctx.textAlign = "center";
          ctx.fillText("+", 0, -11 * s);
          ctx.restore();
        },
        title: "Insértala en la línea",
        body: "Al principio, entre dos cartas o al final. Las fichas se apartan para hacerle sitio a la nueva.",
      },
      {
        icon: (ix, iy) => {
          ctx.save();
          ctx.translate(ix, iy);
          ctx.fillStyle = "#a63d2a";
          heart(ctx, -22 * s, -2 * s, 7 * s);
          ctx.fill();
          heart(ctx, -4 * s, -2 * s, 7 * s);
          ctx.fill();
          heart(ctx, 14 * s, -2 * s, 7 * s);
          ctx.fill();
          ctx.font = `800 ${11 * s}px ${DISPLAY}`;
          ctx.fillStyle = "#e9cf8a";
          ctx.textAlign = "center";
          ctx.fillText("+100 / −50", 32 * s, 1 * s);
          ctx.restore();
        },
        title: "Tres vidas, una racha",
        body: "Acierto: +100 y bonus por racha. Fallo: −50, pierdes una vida y la carta se revela en su sitio real.",
      },
    ];

    let ry = py + 106 * s;
    const rowH = 86 * s;
    for (const row of rows) {
      ctx.save();
      ctx.textAlign = "left";
      row.icon(px + 66 * s, ry + 26 * s);
      ctx.font = `800 ${16.5 * s}px ${DISPLAY}`;
      ctx.fillStyle = "#e9cf8a";
      ctx.textAlign = "left";
      ctx.fillText(row.title, px + 122 * s, ry + 14 * s);
      ctx.font = `500 ${14 * s}px ${BODY}`;
      ctx.fillStyle = "rgba(230,211,162,0.85)";
      const words = row.body.split(" ");
      let line = "";
      let ly = ry + 38 * s;
      const maxW = pw - 190 * s;
      for (const w2 of words) {
        const test = line ? line + " " + w2 : w2;
        if (ctx.measureText(test).width > maxW && line) {
          ctx.fillText(line, px + 122 * s, ly);
          line = w2;
          ly += 18 * s;
        } else {
          line = test;
        }
      }
      ctx.fillText(line, px + 122 * s, ly);
      ctx.restore();
      ry += rowH;
      if (row !== rows[rows.length - 1]) {
        ctx.strokeStyle = "rgba(200,162,78,0.18)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px + 46 * s, ry - 42 * s);
        ctx.lineTo(px + pw - 46 * s, ry - 42 * s);
        ctx.stroke();
      }
    }

    ctx.textAlign = "center";
    ctx.font = `italic 500 ${13.5 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(200,162,78,0.85)";
    ctx.fillText("Completa las 10 cartas del gabinete. Cuando una ficha se coloca, su año queda grabado en la línea.", W / 2, py + ph - 108 * s);

    const bw = 210 * s;
    const bh = 50 * s;
    const bx = W / 2 - bw / 2;
    const by = py + ph - 78 * s;
    const hover = this.mx >= bx && this.mx <= bx + bw && this.my >= by && this.my <= by + bh;
    drawButton(ctx, "JUGAR", bx, by, bw, bh, hover);
    this.region("rules-jugar", bx, by, bw, bh);
  }

  private drawPause() {
    const ctx = this.ctx;
    const { W, H, s } = this;
    ctx.fillStyle = "rgba(10,5,2,0.72)";
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${42 * s}px ${DISPLAY}`;
    ctx.fillStyle = "#e9cf8a";
    ctx.fillText("PAUSA", W / 2, H * 0.32);
    drawOrnament(ctx, W / 2, H * 0.32 + 34 * s, 180 * s);

    const bw = 230 * s;
    const bh = 50 * s;
    const btns: Array<[string, string]> = [
      ["pause-resume", "REANUDAR"],
      ["pause-menu", "ABANDONAR PARTIDA"],
    ];
    btns.forEach(([id, label], i) => {
      const bx = W / 2 - bw / 2;
      const by = H * 0.44 + i * (bh + 14 * s);
      const hover = this.mx >= bx && this.mx <= bx + bw && this.my >= by && this.my <= by + bh;
      drawButton(ctx, label, bx, by, bw, bh, hover, i === 0);
      this.region(id, bx, by, bw, bh);
    });
    ctx.font = `italic 500 ${13 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.6)";
    ctx.fillText(`Sonido: ${this.sfx.muted ? "silenciado (M)" : "activo (M)"} · P o Esc para reanudar`, W / 2, H * 0.44 + 2 * (bh + 14 * s) + 22 * s);
  }

  private drawEnd() {
    const ctx = this.ctx;
    const { W, H, s } = this;
    ctx.fillStyle = "rgba(10,5,2,0.78)";
    ctx.fillRect(0, 0, W, H);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const title = this.endWin ? "¡LÍNEA TEMPORAL COMPLETADA!" : "LÍNEA TEMPORAL INTERRUMPIDA";
    const tcol = this.endWin ? "#e9cf8a" : "#e08a6a";
    ctx.font = `italic 500 ${16 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(200,162,78,0.85)";
    ctx.fillText(this.endWin ? "El gabinete queda ordenado" : "Las vidas se han agotado", W / 2, H * 0.2);
    ctx.font = `900 ${Math.min(38 * s, W * 0.045)}px ${DISPLAY}`;
    ctx.fillStyle = "rgba(12,6,3,0.9)";
    ctx.fillText(title, W / 2 + 2, H * 0.262 + 2);
    ctx.fillStyle = tcol;
    ctx.fillText(title, W / 2, H * 0.262);
    drawOrnament(ctx, W / 2, H * 0.315, 260 * s, this.endWin ? "rgba(200,162,78,0.8)" : "rgba(166,61,42,0.8)");

    // estadísticas
    const stats: Array<[string, string]> = [
      ["PUNTUACIÓN", String(this.score)],
      ["ACIERTOS", `${this.correctCount}/${PLACEMENTS}`],
      ["MEJOR RACHA", `×${this.bestStreak}`],
    ];
    const sw = Math.min(W * 0.8, 520 * s);
    const sh = 54 * s;
    let sy = H * 0.375;
    stats.forEach(([label, value], i) => {
      const x = W / 2 - sw / 2;
      rr(ctx, x, sy, sw, sh, 6 * s);
      ctx.fillStyle = i === 0 ? "rgba(46,32,15,0.9)" : "rgba(30,19,10,0.9)";
      ctx.fill();
      ctx.strokeStyle = i === 0 ? "rgba(200,162,78,0.7)" : "rgba(200,162,78,0.3)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.textAlign = "left";
      ctx.font = `700 ${12 * s}px ${DISPLAY}`;
      ctx.fillStyle = "rgba(200,162,78,0.9)";
      ctx.fillText(label, x + 20 * s, sy + sh / 2);
      ctx.textAlign = "right";
      ctx.font = `800 ${(i === 0 ? 26 : 20) * s}px ${DISPLAY}`;
      ctx.fillStyle = "#e9cf8a";
      ctx.fillText(value, x + sw - 20 * s, sy + sh / 2);
      sy += sh + 10 * s;
    });

    if (this.newRecord) {
      const pulse = 0.7 + 0.3 * Math.sin(this.at * 6);
      ctx.textAlign = "center";
      ctx.font = `800 ${15 * s}px ${DISPLAY}`;
      ctx.fillStyle = `rgba(233,207,138,${pulse.toFixed(3)})`;
      ctx.fillText("NUEVO RÉCORD DEL GABINETE", W / 2, sy + 12 * s);
      sy += 30 * s;
    }

    const bw = 250 * s;
    const bh = 52 * s;
    let by = Math.min(sy + 22 * s, H - bh - 64 * s);
    const b1x = W / 2 - bw / 2;
    const h1 = this.mx >= b1x && this.mx <= b1x + bw && this.my >= by && this.my <= by + bh;
    drawButton(ctx, this.endWin ? "JUGAR DE NUEVO" : "INTENTAR DE NUEVO", b1x, by, bw, bh, h1);
    this.region("end-restart", b1x, by, bw, bh);
    by += bh + 12 * s;
    const b2w = 180 * s;
    const b2x = W / 2 - b2w / 2;
    const h2 = this.mx >= b2x && this.mx <= b2x + b2w && this.my >= by && this.my <= by + bh;
    drawButton(ctx, "MENÚ", b2x, by, b2w, bh * 0.86, h2, false);
    this.region("end-menu", b2x, by, b2w, bh * 0.86);

    ctx.textAlign = "center";
    ctx.font = `italic 500 ${12.5 * s}px ${BODY}`;
    ctx.fillStyle = "rgba(230,211,162,0.5)";
    ctx.fillText("Enter para volver a jugar", W / 2, Math.min(by + bh + 26 * s, H - 16 * s));
  }
}

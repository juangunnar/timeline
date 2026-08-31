/**
 * Sonido procedural con WebAudio — sin archivos externos.
 * Todo se sintetiza en el momento; el contexto se crea tras
 * el primer gesto del usuario (política de autoplay).
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
  }

  private tone(
    freq: number,
    dur: number,
    type: OscillatorType = "sine",
    vol = 0.2,
    delay = 0,
    slideTo?: number
  ) {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  private noise(dur: number, vol = 0.1, delay = 0, lp = 1200) {
    if (!this.ctx || !this.master || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = lp;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
  }

  pickup() {
    this.noise(0.12, 0.08, 0, 900);
    this.tone(340, 0.12, "triangle", 0.12, 0.01, 520);
  }
  hoverTick() {
    this.tone(880, 0.05, "square", 0.05);
  }
  drop() {
    this.noise(0.1, 0.07, 0, 700);
    this.tone(240, 0.1, "triangle", 0.1, 0, 180);
  }
  correct(streak: number) {
    const base = 392 * Math.pow(1.06, Math.min(streak, 8));
    this.tone(base, 0.14, "triangle", 0.16);
    this.tone(base * 1.25, 0.14, "triangle", 0.15, 0.07);
    this.tone(base * 1.5, 0.22, "triangle", 0.16, 0.14);
    this.tone(base * 2, 0.3, "sine", 0.08, 0.2);
    this.noise(0.25, 0.05, 0, 5200);
  }
  wrong() {
    this.tone(160, 0.28, "sawtooth", 0.14, 0, 90);
    this.tone(110, 0.32, "square", 0.1, 0.03, 70);
    this.noise(0.2, 0.08, 0, 400);
  }
  deal() {
    this.noise(0.08, 0.05, 0, 2200);
    this.tone(520, 0.07, "sine", 0.06, 0.02, 660);
  }
  life() {
    this.tone(220, 0.4, "sine", 0.14, 0, 110);
  }
  ui() {
    this.tone(660, 0.06, "triangle", 0.08);
    this.tone(990, 0.08, "triangle", 0.06, 0.05);
  }
  win() {
    const seq = [392, 494, 587, 784];
    seq.forEach((f, i) => this.tone(f, 0.22, "triangle", 0.16, i * 0.13));
    this.tone(988, 0.5, "triangle", 0.14, 0.55);
    this.tone(784, 0.6, "sine", 0.08, 0.6);
  }
  lose() {
    const seq = [330, 262, 208, 165];
    seq.forEach((f, i) => this.tone(f, 0.3, "triangle", 0.14, i * 0.18, f * 0.94));
  }
}

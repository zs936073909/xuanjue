/** Tiny synthesised sound kit — no audio files. */
export class Sound {
  muted = false;
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  /** Must be called from a user gesture. */
  unlock() {
    try {
      this.ctx ??= new AudioContext();
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private tone(freq: number, gain: number, decay: number) {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    o.connect(g).connect(this.ctx.destination);
    o.start(now);
    o.stop(now + decay);
  }

  clink(strength = 1) {
    const base = 2100 + Math.random() * 500;
    this.tone(base, 0.05 * strength, 0.28);
    this.tone(base * 1.48, 0.032 * strength, 0.2);
    this.tone(base * 2.31, 0.018 * strength, 0.12);
  }

  rattle() {
    if (!this.ctx || this.muted) return;
    if (!this.noise) {
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.08, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    }
    const src = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    src.buffer = this.noise;
    filter.type = "bandpass";
    filter.frequency.value = 700 + Math.random() * 900;
    filter.Q.value = 2.5;
    g.gain.value = 0.35;
    src.connect(filter).connect(g).connect(this.ctx.destination);
    src.start();
    if (Math.random() < 0.6) this.clink(0.35);
  }

  chime() {
    this.tone(523, 0.07, 1.6);
    this.tone(784, 0.045, 1.4);
    this.tone(1180, 0.02, 1.0);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}

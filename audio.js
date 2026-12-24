/**
 * Procedural Web Audio API sound engine for Gojo's Cursed Techniques.
 * Zero external audio files required — works offline and instantly.
 */
export class CursedAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.humNodes = null;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.5 : 0;
      this.master.connect(this.ctx.destination);
      this._initHum();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
    }
  }

  _initHum() {
    const ctx = this.ctx;

    const makeChannel = (baseFreq, type) => {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.value = baseFreq;
      osc2.type = "sine";
      osc2.frequency.value = baseFreq * 1.505;

      filter.type = "lowpass";
      filter.frequency.value = 600;
      filter.Q.value = 3.5;

      gain.gain.value = 0.0001;

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);

      osc.start();
      osc2.start();
      return { osc, osc2, filter, gain };
    };

    this.humNodes = {
      red: makeChannel(92, "sawtooth"),
      blue: makeChannel(146, "triangle"),
      purple: makeChannel(65, "sawtooth"),
    };
  }

  updateAmbient(redLevel, blueLevel, purpleLevel) {
    if (!this.ctx || !this.humNodes || !this.enabled) return;
    const now = this.ctx.currentTime;

    this.humNodes.red.gain.gain.setTargetAtTime(redLevel * 0.14, now, 0.08);
    this.humNodes.red.filter.frequency.setTargetAtTime(320 + redLevel * 420, now, 0.08);

    this.humNodes.blue.gain.gain.setTargetAtTime(blueLevel * 0.14, now, 0.08);
    this.humNodes.blue.filter.frequency.setTargetAtTime(480 + blueLevel * 650, now, 0.08);

    this.humNodes.purple.gain.gain.setTargetAtTime(purpleLevel * 0.24, now, 0.06);
    this.humNodes.purple.filter.frequency.setTargetAtTime(220 + purpleLevel * 900, now, 0.06);
  }

  playMerge() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Resonant convergence swell
    const osc = ctx.createOscillator();
    const oscHi = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.55);

    oscHi.type = "sine";
    oscHi.frequency.setValueAtTime(330, now);
    oscHi.frequency.exponentialRampToValueAtTime(660, now + 0.28);
    oscHi.frequency.exponentialRampToValueAtTime(220, now + 0.65);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(260, now + 0.65);
    filter.Q.value = 2.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.45, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    osc.connect(filter);
    oscHi.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);

    osc.start(now);
    oscHi.start(now);
    osc.stop(now + 0.75);
    oscHi.stop(now + 0.75);
  }

  playLaunch(type) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const isPurple = type === "purple";

    // Crisp finger-snap / whoosh launch sound as the orb zips away
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isPurple ? 520 : 680, now);
    osc.frequency.exponentialRampToValueAtTime(isPurple ? 110 : 190, now + 0.24);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isPurple ? 0.38 : 0.28, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  playThrow(type) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const isRed = type === "red";

    // Main energy launch + impact tone
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isRed ? "sawtooth" : "triangle";

    if (isRed) {
      // RED: sharp outward repulsion boom
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(52, now + 0.45);
    } else {
      // BLUE: rising gravity vortex suction -> crisp implosion drop
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(620, now + 0.22);
      osc.frequency.exponentialRampToValueAtTime(90, now + 0.5);
    }

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(isRed ? 1200 : 1800, now);
    filter.frequency.exponentialRampToValueAtTime(260, now + 0.5);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.5, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.58);
  }

  playFire() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 1. Sub-bass impact drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.9);

    subGain.gain.setValueAtTime(0.85, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);

    sub.connect(subGain);
    subGain.connect(this.master);
    sub.start(now);
    sub.stop(now + 1.2);

    // 2. Cursed energy roar (filtered noise burst)
    const bufferSize = Math.floor(ctx.sampleRate * 1.1);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.42));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 1.0);
    filter.Q.value = 1.1;

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.65, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.master);
    noise.start(now);

    // 3. High crystalline shimmer
    const ping = ctx.createOscillator();
    const pingGain = ctx.createGain();
    ping.type = "triangle";
    ping.frequency.setValueAtTime(880, now);
    ping.frequency.exponentialRampToValueAtTime(1760, now + 0.18);
    ping.frequency.exponentialRampToValueAtTime(440, now + 0.7);
    pingGain.gain.setValueAtTime(0.22, now);
    pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.75);

    ping.connect(pingGain);
    pingGain.connect(this.master);
    ping.start(now);
    ping.stop(now + 0.8);

    // 4. Glass-shatter crunch burst on impact + dimensional crackle tail (~2.2s)
    for (let s = 0; s < 6; s++) {
      const t0 = now + 0.03 + s * 0.032 + Math.random() * 0.015;
      const shOsc = ctx.createOscillator();
      const shGain = ctx.createGain();
      shOsc.type = "triangle";
      shOsc.frequency.setValueAtTime(2200 + Math.random() * 2800, t0);
      shOsc.frequency.exponentialRampToValueAtTime(520 + Math.random() * 400, t0 + 0.07);
      shGain.gain.setValueAtTime(0.14, t0);
      shGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.08);
      shOsc.connect(shGain);
      shGain.connect(this.master);
      shOsc.start(t0);
      shOsc.stop(t0 + 0.09);
    }

    const crackleTimes = [0.45, 0.72, 1.05, 1.42, 1.85];
    for (const offset of crackleTimes) {
      const t0 = now + offset + Math.random() * 0.08;
      const crack = ctx.createOscillator();
      const crackGain = ctx.createGain();
      crack.type = "sawtooth";
      crack.frequency.setValueAtTime(1400 + Math.random() * 1400, t0);
      crack.frequency.exponentialRampToValueAtTime(220, t0 + 0.09);

      crackGain.gain.setValueAtTime(0.08 * (1 - offset / 2.4), t0);
      crackGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.1);

      crack.connect(crackGain);
      crackGain.connect(this.master);
      crack.start(t0);
      crack.stop(t0 + 0.11);
    }
  }
}

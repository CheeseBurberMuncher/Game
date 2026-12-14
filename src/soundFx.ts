class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volume = 1;
  private lastTickTime = 0;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.ctx && !this.masterGain) {
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx && !this.noiseBuffer) {
      const length = Math.floor(this.ctx.sampleRate * 1.2);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  private getOutputNode(ctx: AudioContext): AudioNode {
    return this.masterGain ?? ctx.destination;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : this.volume, this.ctx.currentTime);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(nextVolume: number) {
    this.volume = Math.max(0, Math.min(1.5, nextVolume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  playSparkTick(speedNormalized = 0.5) {
    const now = performance.now();
    if (now - this.lastTickTime < 42) return;
    this.lastTickTime = now;

    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    // Subtle organic flint/ember crackle burst instead of a synth beep
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200 + speedNormalized * 2400 + Math.random() * 1400, t);
    filter.Q.setValueAtTime(3.2, t);

    const gain = ctx.createGain();
    const peak = 0.018 + speedNormalized * 0.022;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.032 + Math.random() * 0.02);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.getOutputNode(ctx));

    const offset = Math.random() * Math.max(0.1, this.noiseBuffer.duration - 0.1);
    src.start(t, offset, 0.06);
  }

  playPortalOpen() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    // Warm air rush + deep resonant sub-swell
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, t);
    bp.frequency.exponentialRampToValueAtTime(1450, t + 0.42);
    bp.Q.setValueAtTime(1.4, t);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.001, t);
    noiseGain.gain.linearRampToValueAtTime(0.055, t + 0.14);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.65);

    noise.connect(bp);
    bp.connect(noiseGain);
    noiseGain.connect(this.getOutputNode(ctx));
    noise.start(t, 0, 0.7);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, t);
    sub.frequency.exponentialRampToValueAtTime(148, t + 0.38);

    subGain.gain.setValueAtTime(0.001, t);
    subGain.gain.linearRampToValueAtTime(0.055, t + 0.12);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);

    sub.connect(subGain);
    subGain.connect(this.getOutputNode(ctx));
    sub.start(t);
    sub.stop(t + 0.65);
  }

  playPortalClose() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(140, t + 0.34);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.065, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);

    noise.connect(lp);
    lp.connect(noiseGain);
    noiseGain.connect(this.getOutputNode(ctx));
    noise.start(t, 0.1, 0.38);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.3);

    gain.gain.setValueAtTime(0.05, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);

    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(t);
    osc.stop(t + 0.34);
  }

  playSlashArm() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(900, t + 0.12);
    bp.Q.setValueAtTime(2.5, t);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.035, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    src.start(t, 0.2, 0.15);
  }

  playFizzle() {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 0.2);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.04, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

    src.connect(lp);
    lp.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    src.start(t, 0.3, 0.24);
  }

  playRingEquip(equipped: boolean) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;

    // Crisp bronze/brass ring metallic chime + subtle warm shimmer
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(equipped ? 880 : 620, t);
    osc.frequency.exponentialRampToValueAtTime(equipped ? 1320 : 390, t + 0.11);

    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(t);
    osc.stop(t + 0.2);

    if (equipped) {
      const shimmer = ctx.createOscillator();
      const sGain = ctx.createGain();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(1980, t + 0.02);
      sGain.gain.setValueAtTime(0.001, t + 0.02);
      sGain.gain.linearRampToValueAtTime(0.022, t + 0.04);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      shimmer.connect(sGain);
      sGain.connect(this.getOutputNode(ctx));
      shimmer.start(t + 0.02);
      shimmer.stop(t + 0.26);
    }
  }

  playCrystalCollect() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, t);
    osc.frequency.exponentialRampToValueAtTime(1174.66, t + 0.18);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.06, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(gain);
    gain.connect(this.getOutputNode(ctx));
    osc.start(t);
    osc.stop(t + 0.38);
  }
}

export const soundFx = new SoundEngine();


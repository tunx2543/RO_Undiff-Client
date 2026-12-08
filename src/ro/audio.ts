class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;
  public bgmEnabled = true;
  private bgmTimer: ReturnType<typeof setInterval> | null = null;
  private currentTheme: 'town' | 'field' | 'dungeon' | null = null;
  private noteIdx = 0;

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
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    endFreq: number,
    durationSec: number,
    type: OscillatorType,
    volume = 0.08
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  startBgm(theme: 'town' | 'field' | 'dungeon') {
    if (this.currentTheme === theme && this.bgmTimer) return;
    this.stopBgm();
    this.currentTheme = theme;
    if (!this.bgmEnabled || this.muted) return;

    const melodies: Record<'town' | 'field' | 'dungeon', number[]> = {
      // Bright medieval Prontera-inspired acoustic motif
      town: [392.0, 493.88, 587.33, 659.25, 587.33, 493.88, 440.0, 493.88, 392.0, 329.63, 392.0, 440.0],
      // Breezy field adventure motif
      field: [329.63, 392.0, 440.0, 523.25, 493.88, 440.0, 392.0, 329.63, 293.66, 329.63, 392.0, 440.0],
      // Atmospheric subterranean cavern motif
      dungeon: [220.0, 261.63, 246.94, 220.0, 196.0, 220.0, 293.66, 261.63, 220.0, 174.61, 196.0, 220.0],
    };

    const stepMs = theme === 'town' ? 440 : theme === 'field' ? 400 : 520;
    const wave: OscillatorType = theme === 'dungeon' ? 'sine' : 'triangle';
    const seq = melodies[theme];
    this.noteIdx = 0;

    this.bgmTimer = setInterval(() => {
      if (this.muted || !this.bgmEnabled) return;
      const note = seq[this.noteIdx % seq.length];
      this.noteIdx += 1;
      this.tone(note, note * 0.995, (stepMs / 1000) * 0.85, wave, 0.022);
    }, stepMs);
  }

  stopBgm() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) {
      this.stopBgm();
    } else if (this.currentTheme && this.bgmEnabled) {
      const t = this.currentTheme;
      this.currentTheme = null;
      this.startBgm(t);
    }
  }

  playHit() {
    this.tone(240, 90, 0.09, 'triangle', 0.1);
  }

  playCrit() {
    this.tone(420, 140, 0.14, 'sawtooth', 0.1);
  }

  playMagic() {
    this.tone(520, 880, 0.18, 'sine', 0.08);
  }

  playHeal() {
    this.tone(440, 660, 0.22, 'sine', 0.07);
    setTimeout(() => this.tone(660, 880, 0.22, 'sine', 0.06), 90);
  }

  playPickup() {
    this.tone(587, 880, 0.09, 'sine', 0.07);
  }

  playWarp() {
    this.tone(320, 960, 0.35, 'triangle', 0.08);
  }

  playRefineSuccess() {
    this.tone(587.33, 880, 0.18, 'triangle', 0.09);
    setTimeout(() => this.tone(880, 1174.66, 0.25, 'triangle', 0.09), 110);
  }

  playRefineFail() {
    this.tone(220, 75, 0.32, 'sawtooth', 0.09);
  }

  playLevelUp() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => this.tone(n, n, 0.22, 'triangle', 0.09), idx * 95);
    });
  }
}

export const soundFx = new SoundEngine();

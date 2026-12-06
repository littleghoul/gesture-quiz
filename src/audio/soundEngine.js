// Procedural Web Audio SFX Engine for Tactile Gesture Quiz Feedback

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _tone(freq, { type = 'sine', gainPeak = 0.08, duration = 0.18, delay = 0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Distinct ascending pitches for 1(A), 2(B), 3(C), 4(D)
  playSelect(optionIndex = 0) {
    const scale = [60, 64, 67, 72]; // C4, E4, G4, C5
    const midi = scale[Math.max(0, Math.min(3, optionIndex))];
    this._tone(midiToFreq(midi), { type: 'triangle', gainPeak: 0.09, duration: 0.14 });
    this._tone(midiToFreq(midi + 12), { type: 'sine', gainPeak: 0.035, duration: 0.1 });
  }

  playCorrect(streak = 1) {
    const notes = streak >= 3 ? [64, 67, 71, 76, 79] : [64, 67, 72];
    notes.forEach((m, idx) => {
      this._tone(midiToFreq(m), {
        type: 'triangle',
        gainPeak: 0.095,
        duration: 0.32,
        delay: idx * 0.055,
      });
    });
  }

  playWrong() {
    this._tone(midiToFreq(52), { type: 'sawtooth', gainPeak: 0.05, duration: 0.18, delay: 0 });
    this._tone(midiToFreq(47), { type: 'triangle', gainPeak: 0.065, duration: 0.28, delay: 0.1 });
  }

  playNext() {
    this._tone(midiToFreq(69), { type: 'sine', gainPeak: 0.055, duration: 0.12, delay: 0 });
    this._tone(midiToFreq(74), { type: 'sine', gainPeak: 0.055, duration: 0.14, delay: 0.05 });
  }
}

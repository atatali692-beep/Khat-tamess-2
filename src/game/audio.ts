/**
 * Cinematic Procedural Web Audio tactical SFX mixer.
 * Uses a generated convolution valley reverb, stereo panning, dynamic compression,
 * layered ballistic transients (no raw 8-bit oscillator beeps), and a subtle
 * distant battlefield wind/artillery ambient bed.
 */

type SfxKind =
  | 'rifle'
  | 'mg'
  | 'rpg'
  | 'cannon'
  | 'mlrs'
  | 'sam'
  | 'rocket'
  | 'explosion_sm'
  | 'explosion_lg'
  | 'water_splash'
  | 'rubble'
  | 'heli'
  | 'jet'
  | 'alarm'
  | 'victory'
  | 'mega_alert'
  | 'spawn'
  | 'battle_start';

const MIN_INTERVAL_MS: Record<SfxKind, number> = {
  rifle: 95,
  mg: 75,
  rpg: 210,
  cannon: 190,
  mlrs: 240,
  sam: 220,
  rocket: 200,
  explosion_sm: 120,
  explosion_lg: 280,
  water_splash: 220,
  rubble: 320,
  heli: 260,
  jet: 1400,
  alarm: 2400,
  victory: 2200,
  mega_alert: 1100,
  spawn: 160,
  battle_start: 2000,
};

export class TacticalAudioMixer {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private sfxGain: GainNode | null = null;
  private reverbSend: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private lastPlayed: Partial<Record<SfxKind, number>> = {};
  private volume = 0.78;
  private muted = false;
  private musicVolume = 0.34;
  private musicMuted = false;
  private ambientTimer: number | null = null;
  private windGain: GainNode | null = null;

  public configure(volume: number, muted: boolean, musicVolume = 0.34, musicMuted = false): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    this.musicVolume = Math.max(0, Math.min(1, musicVolume));
    this.musicMuted = musicMuted;

    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(
        this.muted || this.musicMuted ? 0 : this.musicVolume * 0.48,
        this.ctx.currentTime,
        0.06
      );
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master broadcast limiter/compressor keeps huge battles punchy without clipping
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 14;
      compressor.ratio.value = 10;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;

      // Subtle warm lowpass to prevent ear-fatiguing digital harshness
      const masterTone = this.ctx.createBiquadFilter();
      masterTone.type = 'lowpass';
      masterTone.frequency.value = 10500;
      masterTone.Q.value = 0.5;
      compressor.connect(masterTone);
      masterTone.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : this.volume;
      this.sfxGain.connect(compressor);

      // Generated outdoor valley convolution reverb (adds real depth & distance!)
      const convolver = this.ctx.createConvolver();
      convolver.buffer = this.buildImpulseResponse(1.65, 2.8);
      this.reverbSend = this.ctx.createGain();
      this.reverbSend.gain.value = 0.28;
      this.reverbSend.connect(convolver);
      convolver.connect(this.sfxGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.muted || this.musicMuted ? 0 : this.musicVolume * 0.48;
      this.musicGain.connect(compressor);

      this.buildNoiseBuffer();
      this.startAmbientBattleBed();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public dispose(): void {
    if (this.ambientTimer !== null) {
      window.clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  private buildNoiseBuffer(): void {
    if (!this.ctx) return;
    const length = this.ctx.sampleRate * 3;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Warm pink-tinted white noise (sounds far more organic than harsh digital static)
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, white * 0.52 + (b0 + b1 + b2) * 1.65));
    }
    this.noiseBuffer = buffer;
  }

  private buildImpulseResponse(durationSec: number, decay: number): AudioBuffer {
    const rate = this.ctx!.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = this.ctx!.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        const raw = (Math.random() * 2 - 1) * env;
        // Darken tail so outdoor canyon echoes sound warm, never metallic
        lp = lp * 0.65 + raw * 0.35;
        d[i] = lp;
      }
    }
    return buf;
  }

  /**
   * Subtle realistic outdoor battlefield wind + occasional faint distant artillery rumble.
   * Zero cheesy sawtooth loops!
   */
  private startAmbientBattleBed(): void {
    if (!this.ctx || !this.musicGain || !this.noiseBuffer) return;

    // Continuous very soft desert/valley wind bed
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 210;
    windFilter.Q.value = 1.2;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.14;

    windSrc.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.musicGain);
    windSrc.start();

    if (this.ambientTimer !== null) return;
    this.ambientTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
      if (this.muted || this.musicMuted || this.musicVolume <= 0.01) return;
      const now = this.ctx.currentTime;

      // Drift wind lowpass slightly for living outdoor atmosphere
      windFilter.frequency.setTargetAtTime(160 + Math.random() * 140, now, 1.1);

      // Occasional distant muffled warzone artillery thump
      if (Math.random() < 0.42) {
        const pan = (Math.random() - 0.5) * 1.4;
        const out = this.makePanner(this.musicGain, pan);
        this.playFilteredNoise(out, now, 0.95 + Math.random() * 0.6, 130, 68, 'lowpass', 0.24, 0.8);
        this.playSubDrop(out, now, 62, 24, 0.55, 0.14);
      }
    }, 2400);
  }

  private canPlay(kind: SfxKind): boolean {
    if (this.muted || this.volume <= 0.01) return false;
    if (!this.ctx || !this.sfxGain || this.ctx.state !== 'running') return false;
    const now = performance.now();
    const prev = this.lastPlayed[kind] ?? 0;
    if (now - prev < MIN_INTERVAL_MS[kind]) return false;
    this.lastPlayed[kind] = now;
    return true;
  }

  private makePanner(target: AudioNode, pan = 0): AudioNode {
    if (!this.ctx || typeof this.ctx.createStereoPanner !== 'function') return target;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
    p.connect(target);
    return p;
  }

  public play(kind: SfxKind, panHint?: number): void {
    if (!this.canPlay(kind) || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const jitter = 0.9 + Math.random() * 0.2;
    const pan = panHint ?? (Math.random() - 0.5) * 0.7;
    const bus = this.makePanner(this.sfxGain, pan);
    const rev = this.reverbSend;

    switch (kind) {
      case 'rifle': {
        // Authentic crisp supersonic crack + chamber punch
        this.playFilteredNoise(bus, now, 0.048, 2900 * jitter, 780, 'bandpass', 0.18, 1.3);
        this.playFilteredNoise(bus, now + 0.004, 0.075, 1100 * jitter, 320, 'lowpass', 0.12, 0.8);
        this.playSubDrop(bus, now, 210 * jitter, 68, 0.045, 0.14);
        if (rev) this.playFilteredNoise(rev, now + 0.01, 0.09, 1300, 480, 'bandpass', 0.08, 0.9);
        break;
      }

      case 'mg': {
        // Punchy heavy-caliber bark + metallic bolt thump (zero 8-bit square wave!)
        this.playFilteredNoise(bus, now, 0.065, 1680 * jitter, 420, 'bandpass', 0.22, 1.1);
        this.playFilteredNoise(bus, now, 0.09, 520, 180, 'lowpass', 0.18, 0.9);
        this.playSubDrop(bus, now, 165 * jitter, 52, 0.065, 0.22);
        if (rev) this.playFilteredNoise(rev, now + 0.01, 0.12, 900, 320, 'bandpass', 0.09, 0.8);
        break;
      }

      case 'rpg': {
        // Real RPG-7 ignition pop + pressurized backblast whoosh
        this.playSubDrop(bus, now, 150 * jitter, 42, 0.18, 0.34);
        this.playFilteredNoise(bus, now, 0.11, 2100, 480, 'lowpass', 0.26, 0.9);
        this.playFilteredNoise(bus, now + 0.03, 0.42, 1850 * jitter, 620, 'bandpass', 0.22, 1.6);
        if (rev) this.playFilteredNoise(rev, now + 0.05, 0.36, 980, 340, 'bandpass', 0.16, 1.0);
        break;
      }

      case 'cannon': {
        // 120mm main tank gun: massive breech thump + supersonic air-crack + canyon roll
        this.playSubDrop(bus, now, 128 * jitter, 24, 0.46, 0.52);
        this.playFilteredNoise(bus, now, 0.075, 2400, 520, 'highpass', 0.24, 0.7);
        this.playFilteredNoise(bus, now, 0.58, 720, 140, 'lowpass', 0.44, 0.75);
        if (rev) {
          this.playFilteredNoise(rev, now + 0.04, 0.72, 480, 150, 'lowpass', 0.28, 0.65);
        }
        break;
      }

      case 'mlrs': {
        // Screaming artillery rocket ignition rip
        this.playSubDrop(bus, now, 140 * jitter, 52, 0.14, 0.24);
        this.playFilteredNoise(bus, now, 0.44, 2900 * jitter, 820, 'bandpass', 0.25, 2.2);
        this.playFilteredNoise(bus, now + 0.06, 0.38, 1250, 420, 'bandpass', 0.16, 1.2);
        break;
      }

      case 'sam': {
        // Crisp solid-fuel surface-to-air missile boost
        this.playSubDrop(bus, now, 190 * jitter, 60, 0.15, 0.24);
        this.playFilteredNoise(bus, now, 0.52, 3400 * jitter, 980, 'bandpass', 0.24, 2.5);
        this.playFilteredNoise(bus, now, 0.32, 950, 420, 'highpass', 0.12, 0.8);
        break;
      }

      case 'rocket': {
        this.playFilteredNoise(bus, now, 0.32, 2200 * jitter, 680, 'bandpass', 0.18, 1.8);
        break;
      }

      case 'explosion_sm': {
        // Tight mortar/grenade impact + debris snap
        this.playSubDrop(bus, now, 118 * jitter, 26, 0.3, 0.36);
        this.playFilteredNoise(bus, now, 0.08, 2200, 620, 'bandpass', 0.22, 0.9);
        this.playFilteredNoise(bus, now, 0.44, 680 * jitter, 140, 'lowpass', 0.3, 0.7);
        if (rev) this.playFilteredNoise(rev, now + 0.03, 0.48, 420, 120, 'lowpass', 0.18, 0.7);
        break;
      }

      case 'explosion_lg': {
        // Heavy vehicle / fuel-depot detonation: transient crack + sub shockwave + rolling roar + shrapnel
        this.playSubDrop(bus, now, 108 * jitter, 18, 0.82, 0.58);
        this.playFilteredNoise(bus, now, 0.09, 3200, 740, 'bandpass', 0.32, 0.8);
        this.playFilteredNoise(bus, now, 1.15, 580 * jitter, 95, 'lowpass', 0.5, 0.65);
        this.playFilteredNoise(bus, now + 0.12, 0.82, 1380, 290, 'bandpass', 0.2, 1.1);
        // Subtle crackling debris tail
        for (let k = 0; k < 3; k++) {
          this.playFilteredNoise(
            bus,
            now + 0.18 + k * 0.14 + Math.random() * 0.08,
            0.09,
            1900 + Math.random() * 1100,
            600,
            'bandpass',
            0.12,
            2.0
          );
        }
        if (rev) {
          this.playFilteredNoise(rev, now + 0.06, 1.25, 360, 95, 'lowpass', 0.34, 0.6);
        }
        break;
      }

      case 'water_splash': {
        this.playFilteredNoise(bus, now, 0.56, 1950 * jitter, 380, 'bandpass', 0.28, 0.75);
        this.playFilteredNoise(bus, now + 0.05, 0.68, 760, 180, 'lowpass', 0.24, 0.65);
        break;
      }

      case 'rubble': {
        // Concrete structure collapse + tumbling stone rumble
        this.playSubDrop(bus, now, 78, 22, 0.55, 0.36);
        this.playFilteredNoise(bus, now, 1.05, 420, 110, 'lowpass', 0.38, 0.8);
        for (let k = 0; k < 4; k++) {
          this.playFilteredNoise(
            bus,
            now + k * 0.16 + Math.random() * 0.06,
            0.22,
            880 + Math.random() * 520,
            220,
            'bandpass',
            0.16,
            1.4
          );
        }
        break;
      }

      case 'heli': {
        // Muffled turbine rotor blade chop
        this.playFilteredNoise(bus, now, 0.12, 165 * jitter, 90, 'lowpass', 0.14, 1.4);
        this.playSubDrop(bus, now, 72, 48, 0.1, 0.08);
        break;
      }

      case 'jet': {
        this.playJetPass(now);
        break;
      }

      case 'alarm': {
        // Authentic muffled base Klaxon horn (warm dual-brass, NOT harsh sawtooth beep!)
        this.playBrassHorn(bus, now, 220, 196, 0.44, 0.2);
        this.playBrassHorn(bus, now + 0.5, 220, 196, 0.44, 0.2);
        break;
      }

      case 'mega_alert': {
        // Cinematic military radio chime + deep impact swell
        this.playSubDrop(bus, now, 110, 38, 0.48, 0.32);
        this.playBrassHorn(bus, now, 293.66, 293.66, 0.24, 0.14);
        this.playBrassHorn(bus, now + 0.12, 440, 440, 0.42, 0.16);
        this.playFilteredNoise(bus, now, 0.055, 2600, 1400, 'bandpass', 0.09, 2.2);
        break;
      }

      case 'battle_start': {
        // Commanding deep war-horn blast when PREP_STAGING ends!
        this.playSubDrop(bus, now, 130, 30, 0.9, 0.42);
        this.playBrassHorn(bus, now, 146.83, 146.83, 1.15, 0.22);
        this.playBrassHorn(bus, now + 0.04, 220, 220, 1.1, 0.16);
        if (rev) this.playBrassHorn(rev, now + 0.08, 146.83, 146.83, 1.1, 0.18);
        break;
      }

      case 'victory': {
        // Warm cinematic low-brass triad resolution
        this.playSubDrop(bus, now, 98, 28, 1.0, 0.34);
        this.playBrassHorn(bus, now, 196, 196, 1.1, 0.16);
        this.playBrassHorn(bus, now + 0.12, 246.94, 246.94, 1.05, 0.14);
        this.playBrassHorn(bus, now + 0.24, 293.66, 293.66, 1.25, 0.18);
        break;
      }

      case 'spawn': {
        // Subtle crisp tactical radio confirmation click (non-fatiguing for rapid TikTok gifts)
        this.playFilteredNoise(bus, now, 0.032, 2400, 1200, 'bandpass', 0.08, 2.4);
        this.playSubDrop(bus, now, 320, 140, 0.06, 0.07);
        break;
      }
    }
  }

  private playSubDrop(
    target: AudioNode,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.max(18, freqStart), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(16, freqEnd), startTime + duration);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.008, duration * 0.15));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(target);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.03);
  }

  private playBrassHorn(
    target: AudioNode,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number
  ): void {
    if (!this.ctx) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freqStart, startTime);
    osc1.frequency.exponentialRampToValueAtTime(freqEnd, startTime + duration);
    osc2.frequency.setValueAtTime(freqStart * 0.996, startTime);
    osc2.frequency.exponentialRampToValueAtTime(freqEnd * 0.996, startTime + duration);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(240, freqStart * 2.1), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(360, freqStart * 3.8), startTime + duration * 0.25);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, freqStart * 1.5), startTime + duration);
    filter.Q.value = 1.1;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.045, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(target);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.04);
    osc2.stop(startTime + duration + 0.04);
  }

  private playFilteredNoise(
    target: AudioNode,
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    filterType: BiquadFilterType,
    gainPeak: number,
    q: number
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(35, freqStart), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(35, freqEnd), startTime + duration);
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.012, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(target);
    source.start(startTime, Math.random() * 1.4, duration + 0.03);
  }

  private playJetPass(startTime: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const duration = 2.0;

    // Stereo left-to-right or right-to-left supersonic Doppler sweep!
    const pan = this.ctx.createStereoPanner?.();
    const dir = Math.random() < 0.5 ? 1 : -1;
    if (pan) {
      pan.pan.setValueAtTime(-0.85 * dir, startTime);
      pan.pan.linearRampToValueAtTime(0.85 * dir, startTime + duration);
      pan.connect(this.sfxGain);
    }
    const out: AudioNode = pan ?? this.sfxGain;

    // Afterburner air-tear roar
    this.playFilteredNoise(out, startTime, duration, 1950, 260, 'bandpass', 0.34, 1.3);
    // Low turbine boom rumble as jet passes overhead
    this.playFilteredNoise(out, startTime + 0.2, duration * 0.8, 360, 110, 'lowpass', 0.36, 0.9);
  }
}

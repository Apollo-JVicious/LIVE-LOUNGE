import { assetUrl } from '../assetUrl.ts';
import type { OutfitId, VibeId, ZoneId } from '../types.ts';
import { VIBE_PRESETS } from '../types.ts';

export interface CompanionActionCallbacks {
  setVibe: (v: VibeId) => void;
  setOutfit: (o: OutfitId) => void;
  gotoZone: (z: ZoneId) => void;
  sailTo: (name: string) => void;
  toggleSpider: (force?: boolean) => void;
  toggleSword: (force?: boolean) => void;
  huntNearestMonster: () => void;
  openStory: () => void;
  trackObjective: () => void;
  healSelf: () => void;
  triggerKaiju: () => void;
  buildPreset: (itemId: string) => void;
}

const COLAB_URL_STORAGE = 'kimuki_colab_ai_url_v1';

export class CompanionAndAudioController {
  public musicOn = false;
  public voiceOn = true;
  public voiceDuck = true;
  public autoAi = true;

  public colabUrl = '';
  public activeBadge = 'AI: Built-in Companion';
  public speakingLevel = 0;

  private audioCtx: AudioContext | null = null;
  private masterComp: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainLoading = false;
  private currentStemSource: AudioBufferSourceNode | null = null;
  private activeVibe: VibeId = 'golden_lounge';
  private musicUserDisabled = false;
  private stemLoading = false;
  private stemReqId = 0;
  private padNodes: { oscs: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private readonly wavCache = new Map<string, AudioBuffer>();

  constructor(private readonly callbacks: CompanionActionCallbacks) {
    try {
      const saved = localStorage.getItem(COLAB_URL_STORAGE) ?? '';
      if (saved) this.setColabUrl(saved);
    } catch {
      // ignore storage access issues
    }
    if (typeof window !== 'undefined') {
      const onGesture = () => this.unlockOnFirstGesture();
      window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
      window.addEventListener('mousedown', onGesture, { capture: true, passive: true });
      window.addEventListener('keydown', onGesture, { capture: true, passive: true });
      window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    }
  }

  public unlockOnFirstGesture(): void {
    this.ensureAudioUnlocked();
    void this.audioCtx?.resume().catch(() => undefined);
    if (!this.musicUserDisabled && !this.currentStemSource && !this.stemLoading) {
      this.musicOn = true;
      void this.playStemForVibe(this.activeVibe);
    }
  }

  public isAudioRunning(): boolean {
    return Boolean(this.audioCtx && this.audioCtx.state === 'running');
  }

  public async enableOrToggleSound(): Promise<boolean> {
    if (!this.isAudioRunning() || !this.musicOn) {
      this.ensureAudioUnlocked();
      if (this.audioCtx) {
        await this.audioCtx.resume().catch(() => undefined);
      }
      this.musicUserDisabled = false;
      this.musicOn = true;
      await this.playStemForVibe(this.activeVibe);
      this.playSoundConfirmChime();
      return true;
    }
    await this.toggleMusic(false);
    return false;
  }

  private playSoundConfirmChime(): void {
    if (!this.audioCtx || !this.sfxGain || this.audioCtx.state !== 'running') return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    for (const [idx, freq] of [880, 1318.5].entries()) {
      const t0 = now + idx * 0.045;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09, t0);
      g.gain.exponentialRampToValueAtTime(0.003, t0 + 0.14);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    }
  }

  public setColabUrl(url: string): string {
    let clean = url.trim().replace(/\/+$/, '');
    if (clean && !clean.endsWith('/v1')) clean = `${clean}/v1`;
    this.colabUrl = clean;
    try {
      if (clean) localStorage.setItem(COLAB_URL_STORAGE, clean);
      else localStorage.removeItem(COLAB_URL_STORAGE);
    } catch {
      // ignore
    }
    this.activeBadge = clean ? 'AI: Colab GPU (Remote)' : 'AI: Built-in Companion';
    return this.colabUrl;
  }

  public ensureAudioUnlocked(): void {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => undefined);
      }
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.audioCtx = new Ctor();
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }

    this.masterComp = this.audioCtx.createDynamicsCompressor();
    this.masterComp.threshold.value = -14;
    this.masterComp.knee.value = 18;
    this.masterComp.ratio.value = 4;
    this.masterComp.connect(this.audioCtx.destination);

    this.musicGain = this.audioCtx.createGain();
    this.musicGain.gain.value = 0.36;
    this.musicGain.connect(this.masterComp);

    this.sfxGain = this.audioCtx.createGain();
    this.sfxGain.gain.value = 0.90;
    this.sfxGain.connect(this.masterComp);

    this.rainFilter = this.audioCtx.createBiquadFilter();
    this.rainFilter.type = 'lowpass';
    this.rainFilter.frequency.value = 7200;
    this.rainGain = this.audioCtx.createGain();
    this.rainGain.gain.value = 0.0;
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterComp);
  }

  public updateWeatherAudio(rainIntensity: number, stormIntensity: number, isIndoors: boolean): void {
    if (!this.audioCtx || !this.rainGain || !this.rainFilter) return;
    if (this.audioCtx.state !== 'running') return;
    const now = this.audioCtx.currentTime;
    const wet = Math.max(0, Math.min(1, rainIntensity + stormIntensity * 0.35));

    if (wet > 0.06 && !this.rainSource && !this.rainLoading && this.musicOn) {
      this.rainLoading = true;
      const rainUrl = assetUrl('assets/audio/SW_MidnightRain_Loop.mp3');
      void (async () => {
        try {
          let buf = this.wavCache.get(rainUrl);
          if (!buf && this.audioCtx) {
            const res = await fetch(rainUrl);
            if (!res.ok) return;
            const arr = await res.arrayBuffer();
            buf = await this.audioCtx.decodeAudioData(arr);
            this.wavCache.set(rainUrl, buf);
          }
          if (!buf || !this.audioCtx || !this.rainFilter || this.rainSource) return;
          const src = this.audioCtx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          src.connect(this.rainFilter);
          src.start(0);
          this.rainSource = src;
        } catch {
          // ignore offline/decode error
        } finally {
          this.rainLoading = false;
        }
      })();
    }

    const targetGain = this.musicOn ? wet * (isIndoors ? 0.16 : 0.30) : 0;
    const targetCutoff = isIndoors ? 1050 : 6200 + stormIntensity * 2400;
    this.rainGain.gain.setTargetAtTime(targetGain, now, 0.35);
    this.rainFilter.frequency.setTargetAtTime(targetCutoff, now, 0.35);
  }

  public playThunderRumbleSfx(): void {
    if (!this.audioCtx || !this.sfxGain || !this.musicOn || this.audioCtx.state !== 'running') return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    const dur = 1.65;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const p = i / data.length;
      const env = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * Math.pow(1 - p, 1.45);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(190, now);
    lp.frequency.exponentialRampToValueAtTime(52, now + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + dur);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
  }

  private startFallbackPad(): void {
    this.stopFallbackPad();
    if (!this.audioCtx || !this.musicGain || !this.musicOn) return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 680;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.8);

    filter.connect(gain);
    gain.connect(this.musicGain);

    const chord =
      this.activeVibe === 'midnight_vibe'
        ? [196.0, 233.08, 293.66, 349.23]
        : this.activeVibe === 'lofi_chill'
          ? [174.61, 220.0, 261.63, 329.63]
          : [196.0, 246.94, 293.66, 369.99];
    const detunes = [-4, 3, -2, 5];
    const oscs: OscillatorNode[] = [];
    chord.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.setValueAtTime(detunes[idx] ?? 0, now);
      osc.connect(filter);
      osc.start(now);
      oscs.push(osc);
    });

    this.padNodes = { oscs, filter, gain };
  }

  private stopFallbackPad(): void {
    if (!this.padNodes) return;
    const { oscs, filter, gain } = this.padNodes;
    this.padNodes = null;
    for (const osc of oscs) {
      try {
        osc.stop();
      } catch {
        // ignore
      }
      try {
        osc.disconnect();
      } catch {
        // ignore
      }
    }
    try {
      filter.disconnect();
    } catch {
      // ignore
    }
    try {
      gain.disconnect();
    } catch {
      // ignore
    }
  }

  public async toggleMusic(force?: boolean): Promise<boolean> {
    this.musicOn = force ?? !this.musicOn;
    this.musicUserDisabled = !this.musicOn;
    if (this.musicOn) {
      this.ensureAudioUnlocked();
      if (this.audioCtx) {
        await this.audioCtx.resume().catch(() => undefined);
      }
      await this.playStemForVibe(this.activeVibe);
    } else {
      this.stemReqId++;
      this.stemLoading = false;
      this.stopFallbackPad();
      if (this.currentStemSource) {
        try {
          this.currentStemSource.stop();
        } catch {
          // ignore
        }
        this.currentStemSource = null;
      }
    }
    return this.musicOn;
  }

  public async playStemForVibe(vibe: VibeId): Promise<void> {
    this.activeVibe = vibe;
    if (!this.musicOn || !this.audioCtx || !this.musicGain) return;
    const file = VIBE_PRESETS[vibe]?.stemFile;
    if (!file) return;

    const reqId = ++this.stemReqId;
    this.stemLoading = true;
    try {
      await this.audioCtx.resume().catch(() => undefined);
      if (reqId !== this.stemReqId || !this.musicOn || !this.audioCtx || !this.musicGain) return;

      let buf = this.wavCache.get(file);
      if (!buf) {
        const res = await fetch(file);
        if (!res.ok) throw new Error(`Stem fetch failed (${res.status}): ${file}`);
        const arr = await res.arrayBuffer();
        if (reqId !== this.stemReqId || !this.musicOn) return;
        buf = await this.audioCtx.decodeAudioData(arr);
        this.wavCache.set(file, buf);
      }

      if (reqId !== this.stemReqId || !this.musicOn || !this.audioCtx || !this.musicGain) return;
      await this.audioCtx.resume().catch(() => undefined);
      if (reqId !== this.stemReqId || !this.musicOn || !this.audioCtx || !this.musicGain) return;

      this.stopFallbackPad();
      if (this.currentStemSource) {
        try {
          this.currentStemSource.stop();
        } catch {
          // ignore
        }
        this.currentStemSource = null;
      }
      const src = this.audioCtx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.musicGain);
      src.start(0);
      this.currentStemSource = src;
    } catch {
      if (reqId === this.stemReqId && this.musicOn) {
        this.startFallbackPad();
      }
    } finally {
      if (reqId === this.stemReqId) {
        this.stemLoading = false;
      }
    }
  }

  public playSwordSlashSfx(stage: 1 | 2 | 3, hit: boolean, kill: boolean, moonlit = false): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const pitchJitter = 0.96 + Math.random() * 0.08;

    // 1. Dual-band anime razor air-whip (low body sweep + crisp silk/steel air slice)
    const dur = stage === 3 ? 0.26 : 0.165;
    const bufSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      const env = Math.pow(Math.sin((i / bufSize) * Math.PI), 0.72);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const bodyFilt = ctx.createBiquadFilter();
    bodyFilt.type = 'bandpass';
    bodyFilt.Q.value = stage === 3 ? 1.5 : 2.1;
    bodyFilt.frequency.setValueAtTime((stage === 1 ? 2600 : stage === 2 ? 3200 : 4100) * pitchJitter, now);
    bodyFilt.frequency.exponentialRampToValueAtTime(stage === 3 ? 280 : 420, now + dur);

    const whooshGain = ctx.createGain();
    whooshGain.gain.setValueAtTime(0.01, now);
    whooshGain.gain.linearRampToValueAtTime(stage === 3 ? 0.85 : 0.68, now + 0.014);
    whooshGain.gain.exponentialRampToValueAtTime(0.008, now + dur);
    noiseSrc.connect(bodyFilt);
    bodyFilt.connect(whooshGain);
    whooshGain.connect(this.sfxGain);
    noiseSrc.start(now);

    // High-air razor sheen layer
    const sheenSrc = ctx.createBufferSource();
    sheenSrc.buffer = noiseBuf;
    const hiFilt = ctx.createBiquadFilter();
    hiFilt.type = 'highpass';
    hiFilt.frequency.setValueAtTime(5200 * pitchJitter, now);
    hiFilt.frequency.exponentialRampToValueAtTime(1600, now + dur * 0.85);
    const sheenGain = ctx.createGain();
    sheenGain.gain.setValueAtTime(stage === 3 ? 0.34 : 0.24, now);
    sheenGain.gain.exponentialRampToValueAtTime(0.004, now + dur * 0.85);
    sheenSrc.connect(hiFilt);
    hiFilt.connect(sheenGain);
    sheenGain.connect(this.sfxGain);
    sheenSrc.start(now);

    // 2. FM Katana Metallic Steel "Shing" (inharmonic steel partials + subtle FM shimmer)
    const steelRatios = stage === 1 ? [1180, 1860] : stage === 2 ? [1390, 2190] : [1640, 2560, 3480];
    const modOsc = ctx.createOscillator();
    modOsc.type = 'sine';
    modOsc.frequency.setValueAtTime((stage === 3 ? 640 : 490) * pitchJitter, now);
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(stage === 3 ? 520 : 320, now);
    modGain.gain.exponentialRampToValueAtTime(12, now + 0.14);
    modOsc.connect(modGain);
    modOsc.start(now);
    modOsc.stop(now + 0.22);

    steelRatios.forEach((rawF, idx) => {
      const f = rawF * (moonlit ? 1.12 : 1.0) * pitchJitter;
      const carrier = ctx.createOscillator();
      carrier.type = idx === 0 ? 'triangle' : 'sine';
      carrier.frequency.setValueAtTime(f, now);
      carrier.frequency.exponentialRampToValueAtTime(f * 0.72, now + (stage === 3 ? 0.25 : 0.17));
      modGain.connect(carrier.frequency);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(idx === 0 ? 0.22 : 0.11, now);
      cg.gain.exponentialRampToValueAtTime(0.003, now + (stage === 3 ? 0.26 : 0.18));
      carrier.connect(cg);
      cg.connect(this.sfxGain!);
      carrier.start(now);
      carrier.stop(now + (stage === 3 ? 0.28 : 0.19));
    });

    // 3. Psychic Electric Arc Crackle (short crisp astral spark burst)
    const sparkDur = 0.065;
    const sparkBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sparkDur), ctx.sampleRate);
    const sd = sparkBuf.getChannelData(0);
    for (let i = 0; i < sd.length; i++) {
      const snap = i % 19 < 4 ? 1.0 : 0.25;
      sd[i] = (Math.random() * 2 - 1) * snap * (1 - i / sd.length);
    }
    const sparkSrc = ctx.createBufferSource();
    sparkSrc.buffer = sparkBuf;
    const sparkFilt = ctx.createBiquadFilter();
    sparkFilt.type = 'bandpass';
    sparkFilt.Q.value = 5.5;
    sparkFilt.frequency.setValueAtTime(4800 * pitchJitter, now);
    const sparkGain = ctx.createGain();
    sparkGain.gain.setValueAtTime(stage === 3 ? 0.28 : 0.17, now);
    sparkGain.gain.exponentialRampToValueAtTime(0.004, now + sparkDur);
    sparkSrc.connect(sparkFilt);
    sparkFilt.connect(sparkGain);
    sparkGain.connect(this.sfxGain);
    sparkSrc.start(now + 0.01);

    // 4. Punchy sub-bass impact thump + crisp filtered slash crunch on hit
    if (hit) {
      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(stage === 3 ? 225 : 195, now);
      thump.frequency.exponentialRampToValueAtTime(38, now + 0.14);
      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(stage === 3 ? 0.78 : 0.64, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.005, now + 0.16);
      thump.connect(thumpGain);
      thumpGain.connect(this.sfxGain);
      thump.start(now);
      thump.stop(now + 0.17);

      const crunchSrc = ctx.createBufferSource();
      crunchSrc.buffer = sparkBuf;
      const crunchFilt = ctx.createBiquadFilter();
      crunchFilt.type = 'bandpass';
      crunchFilt.Q.value = 1.8;
      crunchFilt.frequency.setValueAtTime(1450 * pitchJitter, now);
      crunchFilt.frequency.exponentialRampToValueAtTime(320, now + 0.06);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(stage === 3 ? 0.45 : 0.34, now);
      cg.gain.exponentialRampToValueAtTime(0.004, now + 0.065);
      crunchSrc.connect(crunchFilt);
      crunchFilt.connect(cg);
      cg.connect(this.sfxGain);
      crunchSrc.start(now);
    }

    if (kill) {
      for (const [f, delay] of [
        [1318.5, 0.0],
        [1760.0, 0.04],
        [2349.3, 0.085],
      ] as Array<[number, number]>) {
        const chime = ctx.createOscillator();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(f, now + delay);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.22, now + delay);
        cg.gain.exponentialRampToValueAtTime(0.004, now + delay + 0.32);
        chime.connect(cg);
        cg.connect(this.sfxGain);
        chime.start(now + delay);
        chime.stop(now + delay + 0.34);
      }
    }
  }

  public playPerfectDodgeSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    const ctx = this.audioCtx;
    const now = ctx.currentTime;

    // 1. Crystalline Witch-Time slow-mo pitch warp shimmer
    const warp = ctx.createOscillator();
    warp.type = 'sine';
    warp.frequency.setValueAtTime(1480, now);
    warp.frequency.exponentialRampToValueAtTime(420, now + 0.38);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.24, now);
    wg.gain.exponentialRampToValueAtTime(0.003, now + 0.42);
    warp.connect(wg);
    wg.connect(this.sfxGain);
    warp.start(now);
    warp.stop(now + 0.43);

    // 2. Deep sub-bass time-dilation drop
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.34);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.42, now);
    sg.gain.exponentialRampToValueAtTime(0.004, now + 0.36);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.37);

    // 3. Electric cyan counter-ready harmonic ping
    for (const [f, d] of [
      [880, 0.02],
      [1318.5, 0.075],
    ] as Array<[number, number]>) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + d);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.14, now + d);
      cg.gain.exponentialRampToValueAtTime(0.002, now + d + 0.26);
      osc.connect(cg);
      cg.connect(this.sfxGain);
      osc.start(now + d);
      osc.stop(now + d + 0.28);
    }
  }

  public playMartialStrikeSfx(stage: 1 | 2 | 3 | 4 = 1, didHit = false, didKill = false): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => undefined);
    }
    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    const heavy = stage >= 3;

    const dur = stage === 4 ? 0.30 : stage === 3 ? 0.22 : 0.14;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const p = i / data.length;
      const env = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * Math.pow(1 - p, 1.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const whip = ctx.createBufferSource();
    whip.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = heavy ? 1.8 : 2.6;
    bp.frequency.setValueAtTime(heavy ? 1150 : 1650, now);
    bp.frequency.exponentialRampToValueAtTime(heavy ? 240 : 420, now + dur);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(heavy ? 0.42 : 0.30, now);
    wg.gain.exponentialRampToValueAtTime(0.005, now + dur);
    whip.connect(bp);
    bp.connect(wg);
    wg.connect(this.sfxGain);
    whip.start(now);

    const snap = ctx.createOscillator();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(stage === 4 ? 260 : stage === 3 ? 310 : 380, now);
    snap.frequency.exponentialRampToValueAtTime(58, now + (heavy ? 0.14 : 0.085));
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(didHit ? (heavy ? 0.48 : 0.34) : 0.16, now);
    sg.gain.exponentialRampToValueAtTime(0.004, now + (heavy ? 0.16 : 0.095));
    snap.connect(sg);
    sg.connect(this.sfxGain);
    snap.start(now);
    snap.stop(now + (heavy ? 0.17 : 0.10));

    if (didHit || stage === 4) {
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(stage === 4 ? 145 : 120, now);
      sub.frequency.exponentialRampToValueAtTime(34, now + 0.18);
      const subG = ctx.createGain();
      subG.gain.setValueAtTime(didHit ? 0.44 : 0.22, now);
      subG.gain.exponentialRampToValueAtTime(0.004, now + 0.20);
      sub.connect(subG);
      subG.connect(this.sfxGain);
      sub.start(now);
      sub.stop(now + 0.21);
    }

    if (didKill || stage === 4) {
      const notes = didKill ? [523.25, 659.25, 1046.5] : [440, 659.25];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + i * 0.032);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.11, now + i * 0.032);
        cg.gain.exponentialRampToValueAtTime(0.002, now + i * 0.032 + 0.24);
        osc.connect(cg);
        cg.connect(this.sfxGain!);
        osc.start(now + i * 0.032);
        osc.stop(now + i * 0.032 + 0.25);
      });
    }
  }

  public playTransformSfx(toNeko: boolean): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;

    const notes = toNeko ? [440, 659.25, 880, 1318.5] : [659.25, 523.25, 392];
    notes.forEach((f, idx) => {
      const t0 = now + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * (toNeko ? 1.06 : 0.94), t0 + 0.32);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, t0);
      g.gain.exponentialRampToValueAtTime(0.004, t0 + 0.34);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(t0);
      osc.stop(t0 + 0.35);
    });

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(toNeko ? 110 : 140, now);
    sub.frequency.exponentialRampToValueAtTime(45, now + 0.22);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.35, now);
    sg.gain.exponentialRampToValueAtTime(0.005, now + 0.23);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.24);
  }

  public playJumpSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.17, now);
    g.gain.exponentialRampToValueAtTime(0.004, now + 0.13);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.14);

    // Subtle upward air puff
    const dur = 0.09;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const n = ctx.createBufferSource();
    n.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(900, now);
    f.frequency.exponentialRampToValueAtTime(2400, now + dur);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.15, now);
    ng.gain.exponentialRampToValueAtTime(0.004, now + dur);
    n.connect(f);
    f.connect(ng);
    ng.connect(this.sfxGain);
    n.start(now);
  }

  public playDashSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const dur = 0.18;
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((i / data.length) * Math.PI);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.Q.value = 1.6;
    filt.frequency.setValueAtTime(3400, now);
    filt.frequency.exponentialRampToValueAtTime(480, now + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.46, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxGain);
    src.start(now);

    // Sonic zip harmonic
    const zip = ctx.createOscillator();
    zip.type = 'sine';
    zip.frequency.setValueAtTime(980, now);
    zip.frequency.exponentialRampToValueAtTime(290, now + 0.14);
    const zg = ctx.createGain();
    zg.gain.setValueAtTime(0.16, now);
    zg.gain.exponentialRampToValueAtTime(0.004, now + 0.15);
    zip.connect(zg);
    zg.connect(this.sfxGain);
    zip.start(now);
    zip.stop(now + 0.16);
  }

  public playAbilitySfx(kind: 'blast' | 'starfall' | 'vortex' | 'tk'): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;

    if (kind === 'blast') {
      // Layered magical wave chime + shimmering resonant chord + sub whoosh
      const chord = [392.0, 523.25, 659.25, 783.99];
      chord.forEach((f, idx) => {
        const t0 = now + idx * 0.028;
        const osc = ctx.createOscillator();
        osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f * 0.9, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 1.45, t0 + 0.34);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.16, t0 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.004, t0 + 0.42);
        osc.connect(g);
        g.connect(this.sfxGain!);
        osc.start(t0);
        osc.stop(t0 + 0.44);
      });
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(210, now);
      sub.frequency.exponentialRampToValueAtTime(52, now + 0.34);
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.40, now);
      sg.gain.exponentialRampToValueAtTime(0.004, now + 0.36);
      sub.connect(sg);
      sg.connect(this.sfxGain);
      sub.start(now);
      sub.stop(now + 0.38);
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = kind === 'vortex' ? 'sawtooth' : kind === 'starfall' ? 'triangle' : 'sine';
    const fStart = kind === 'starfall' ? 920 : kind === 'vortex' ? 180 : 540;
    const fEnd = kind === 'starfall' ? 110 : kind === 'vortex' ? 420 : 320;
    const dur = kind === 'vortex' ? 0.42 : 0.28;
    osc.frequency.setValueAtTime(fStart, now);
    osc.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.36, now);
    g.gain.exponentialRampToValueAtTime(0.005, now + dur);
    osc.connect(filt);
    filt.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  public playAuraPowerUpSfx(active: boolean): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const freqs = active ? [293.66, 440, 587.33, 880, 1174.66] : [523.25, 392, 261.63];
    freqs.forEach((f, i) => {
      const t0 = now + i * 0.04;
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, t0);
      osc.frequency.exponentialRampToValueAtTime(f * (active ? 1.12 : 0.84), t0 + 0.36);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(active ? 0.16 : 0.12, t0 + 0.035);
      g.gain.exponentialRampToValueAtTime(0.004, t0 + 0.38);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(t0);
      osc.stop(t0 + 0.40);
    });
  }

  public playFootstepSfx(): void {
    if (!this.audioCtx || !this.sfxGain || this.audioCtx.state !== 'running') return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115 + Math.random() * 22, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.045);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.003, now + 0.05);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playHealChimeSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = [659.25, 880, 1174.66, 1318.51, 1760];
    notes.forEach((freq, idx) => {
      const t0 = now + idx * 0.06;
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.02, t0 + 0.42);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.003, t0 + 0.44);
      osc.connect(g);
      g.connect(this.sfxGain!);
      osc.start(t0);
      osc.stop(t0 + 0.46);
    });
  }

  public playPsychicPullSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;

    // 1. Shimmering telekinetic airy whoosh
    const dur = 0.54;
    const bufSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufSize) * Math.PI);
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.4;
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(1680, now + dur * 0.55);
    filter.frequency.exponentialRampToValueAtTime(620, now + dur);
    const wg = ctx.createGain();
    wg.gain.setValueAtTime(0.24, now);
    wg.gain.exponentialRampToValueAtTime(0.005, now + dur);
    noiseSrc.connect(filter);
    filter.connect(wg);
    wg.connect(this.sfxGain);
    noiseSrc.start(now);

    // 2. Resonant ascending psychic swell + crisp catch chime
    for (const [base, target, amp] of [
      [415.3, 830.61, 0.14],
      [622.25, 1244.51, 0.10],
    ] as Array<[number, number, number]>) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.exponentialRampToValueAtTime(target, now + 0.48);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.003, now + 0.52);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.54);
    }

    for (const [freq, delay] of [
      [1046.5, 0.34],
      [1567.98, 0.40],
    ] as Array<[number, number]>) {
      const chime = ctx.createOscillator();
      chime.type = 'triangle';
      chime.frequency.setValueAtTime(freq, now + delay);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.14, now + delay);
      cg.gain.exponentialRampToValueAtTime(0.003, now + delay + 0.28);
      chime.connect(cg);
      cg.connect(this.sfxGain);
      chime.start(now + delay);
      chime.stop(now + delay + 0.30);
    }
  }

  public playKaijuSirenSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;

    for (let pulse = 0; pulse < 2; pulse++) {
      const t0 = now + pulse * 0.62;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, t0);
      osc.frequency.exponentialRampToValueAtTime(760, t0 + 0.30);
      osc.frequency.exponentialRampToValueAtTime(340, t0 + 0.56);

      const subHorn = ctx.createOscillator();
      subHorn.type = 'triangle';
      subHorn.frequency.setValueAtTime(160, t0);
      subHorn.frequency.exponentialRampToValueAtTime(380, t0 + 0.30);
      subHorn.frequency.exponentialRampToValueAtTime(170, t0 + 0.56);

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 920;
      filter.Q.value = 1.6;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.26, t0 + 0.07);
      g.gain.exponentialRampToValueAtTime(0.005, t0 + 0.58);

      osc.connect(filter);
      subHorn.connect(filter);
      filter.connect(g);
      g.connect(this.sfxGain);
      osc.start(t0);
      subHorn.start(t0);
      osc.stop(t0 + 0.59);
      subHorn.stop(t0 + 0.59);
    }

    // Deep Kaiju rumble roar
    const roar = ctx.createOscillator();
    roar.type = 'sawtooth';
    roar.frequency.setValueAtTime(98, now);
    roar.frequency.exponentialRampToValueAtTime(32, now + 0.92);
    const roarFilt = ctx.createBiquadFilter();
    roarFilt.type = 'lowpass';
    roarFilt.frequency.value = 220;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.36, now);
    rg.gain.exponentialRampToValueAtTime(0.005, now + 0.94);
    roar.connect(roarFilt);
    roarFilt.connect(rg);
    rg.connect(this.sfxGain);
    roar.start(now);
    roar.stop(now + 0.95);
  }

  public playAllClearSfx(): void {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    const ctx = this.audioCtx;
    const now = ctx.currentTime;
    for (const [idx, f] of [523.25, 659.25, 783.99].entries()) {
      const t0 = now + idx * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t0);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.2, t0);
      g.gain.exponentialRampToValueAtTime(0.005, t0 + 0.35);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    }
  }

  public async playSfx(fileName: string): Promise<void> {
    this.ensureAudioUnlocked();
    if (!this.audioCtx || !this.sfxGain) return;
    if (this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch {
        // ignore
      }
    }
    const normalizedFile = fileName.replace(/\.wav$/i, '.mp3');
    const path = assetUrl(`assets/audio/${normalizedFile}`);
    try {
      let buf = this.wavCache.get(path);
      if (!buf) {
        const res = await fetch(path);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        buf = await this.audioCtx.decodeAudioData(arr);
        this.wavCache.set(path, buf);
      }
      const src = this.audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(this.sfxGain);
      src.start(0);
    } catch {
      // ignore
    }
  }

  public speakText(text: string): void {
    if (!this.voiceOn || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.04;
      u.pitch = 1.12;
      u.onstart = () => {
        this.speakingLevel = 0.65;
        if (this.voiceDuck && this.musicGain) this.musicGain.gain.value = 0.12;
      };
      u.onend = () => {
        this.speakingLevel = 0;
        if (this.musicGain) this.musicGain.gain.value = 0.36;
      };
      u.onerror = () => {
        this.speakingLevel = 0;
        if (this.musicGain) this.musicGain.gain.value = 0.36;
      };
      window.speechSynthesis.speak(u);
    } catch {
      this.speakingLevel = 0;
    }
  }

  public async askKimuki(prompt: string): Promise<string> {
    const clean = prompt.trim();
    if (!clean) return 'Tell me where to go, what to build, or just say hi!';

    // 1. Parse immediate sandbox/world actions reliably
    const lower = clean.toLowerCase();
    let localActionNote = '';

    if (lower.includes('sail') && lower.includes('torii')) {
      this.callbacks.sailTo('torii_island');
      localActionNote = 'Setting sail for Torii Sanctuary Island now!';
    } else if (lower.includes('sail') && lower.includes('coral')) {
      this.callbacks.sailTo('coral_atoll');
      localActionNote = 'Charting a course across the bay to Coral Atoll Lagoon!';
    } else if (lower.includes('sail') && lower.includes('windmill')) {
      this.callbacks.sailTo('windmill_isle');
      localActionNote = 'Autopilot locked onto Windmill Meadow Isle!';
    } else if (lower.includes('sail') && lower.includes('solstice')) {
      this.callbacks.sailTo('solstice_spire');
      localActionNote = 'Heading toward Solstice Sky-Spire!';
    } else if (lower.includes('build')) {
      if (lower.includes('sakura') || lower.includes('tree')) {
        this.callbacks.buildPreset('sakura_tree');
        localActionNote = 'Planted a new Sakura Tree right ahead of us!';
      } else if (lower.includes('gazebo') || lower.includes('pergola')) {
        this.callbacks.buildPreset('sakura_pergola');
        localActionNote = 'Built a coastal Sakura Pergola ahead!';
      } else {
        this.callbacks.buildPreset('harbor_dock');
        localActionNote = 'Built a timber Harbor Pier Dock right in front of us!';
      }
    } else if (lower.includes('spider') || lower.includes('crawl')) {
      this.callbacks.toggleSpider(true);
      localActionNote = 'Spider-Man parkour mode engaged — any building wall is climbable!';
    } else if (lower.includes('sword') || lower.includes('blade') || lower.includes('psychic')) {
      this.callbacks.toggleSword(true);
      localActionNote = 'Psychic Floating Blade activated — press X / Click to unleash Wind Waves!';
    } else if (lower.includes('monster') || lower.includes('hunt') || lower.includes('fight')) {
      this.callbacks.huntNearestMonster();
      localActionNote = 'Locking onto the nearest Rift hostile in the harbor!';
    } else if (lower.includes('story') || lower.includes('lore') || lower.includes('codex')) {
      this.callbacks.openStory();
      localActionNote = 'Opening the Harbor Ward Chronicle & Lore Codex!';
    } else if (lower.includes('mission') || lower.includes('objective') || lower.includes('quest')) {
      this.callbacks.trackObjective();
      localActionNote = 'Warping straight to our active Harbor Ward objective!';
    } else if (lower.includes('heal') || lower.includes('hp') || lower.includes('tonic')) {
      this.callbacks.healSelf();
      localActionNote = 'Channeling Spirit Resonance to restore HP!';
    } else if (lower.includes('kaiju') || lower.includes('evac') || lower.includes('alert') || lower.includes('siren')) {
      this.callbacks.triggerKaiju();
      localActionNote = 'Engaging Kaiju Emergency Protocol — Citizens to Emerald Shelter!';
    } else if (lower.includes('sakura') || lower.includes('boulevard')) {
      this.callbacks.gotoZone('boulevard');
      localActionNote = 'Heading down to Sakura Coastal Ward!';
    } else if (lower.includes('alley') || lower.includes('city') || lower.includes('street') || lower.includes('plaza')) {
      this.callbacks.gotoZone('street');
      localActionNote = 'Heading to Harbor Plaza & Midtown Breach!';
    } else if (lower.includes('roof') || lower.includes('watchtower')) {
      this.callbacks.gotoZone('rooftop');
      localActionNote = 'Stepping onto Watchtower Rooftop!';
    } else if (lower.includes('loft') || lower.includes('home') || lower.includes('base') || lower.includes('safehouse')) {
      this.callbacks.gotoZone('loft');
      localActionNote = 'Returning to Vanguard Safehouse (Fl.5)!';
    } else if (lower.includes('boss') || lower.includes('cave') || lower.includes('dungeon') || lower.includes('titan')) {
      this.callbacks.gotoZone('dungeon');
      localActionNote = 'Entering Obsidian Cavern Rift — stay sharp!';
    } else if (lower.includes('lofi') || lower.includes('lo-fi')) {
      this.callbacks.setVibe('lofi_chill');
      localActionNote = 'Switched the harbor vibe to Lo-Fi Chill!';
    } else if (lower.includes('midnight') || lower.includes('night')) {
      this.callbacks.setVibe('midnight_vibe');
      localActionNote = 'Dropped into Midnight Vibe with full city bloom!';
    } else if (lower.includes('knit')) {
      this.callbacks.setOutfit('knit');
      localActionNote = 'Swapped into the cozy Knit outfit!';
    } else if (lower.includes('studio')) {
      this.callbacks.setOutfit('studio');
      localActionNote = 'Swapped into the sleek Studio look!';
    }

    // 2. If user connected a remote Colab GPU OpenAI endpoint, ask it for live dialogue!
    if (this.colabUrl) {
      try {
        const modelRes = await fetch(`${this.colabUrl}/models`, { signal: AbortSignal.timeout(3000) });
        let modelId = 'qwen2.5:7b';
        if (modelRes.ok) {
          const mj = (await modelRes.json()) as { data?: Array<{ id: string }> };
          if (mj.data?.[0]?.id) modelId = mj.data[0].id;
        }
        const chatRes = await fetch(`${this.colabUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            model: modelId,
            max_tokens: 90,
            temperature: 0.7,
            messages: [
              {
                role: 'system',
                content:
                  'You are Kimuki, Vanguard Defender of Aurelia Harbor wielding a psychic Resonance Blade to close monster rifts and protect the Six Wards. Reply in 1-2 crisp heroic natural sentences with zero markdown.',
              },
              { role: 'user', content: clean },
            ],
          }),
        });
        if (chatRes.ok) {
          const cj = (await chatRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const reply = cj.choices?.[0]?.message?.content?.trim();
          if (reply) {
            this.activeBadge = `AI: Colab GPU (${modelId})`;
            this.speakText(reply);
            return localActionNote ? `${reply} (${localActionNote})` : reply;
          }
        }
      } catch {
        // graceful fallback to built-in response
      }
    }

    const fallback =
      localActionNote ||
      'Wards are holding along Harbor Plaza! Tell me to "hunt", "mission", "heal", "sail to torii", or ask about Rift threats!';
    this.speakText(fallback);
    return fallback;
  }
}

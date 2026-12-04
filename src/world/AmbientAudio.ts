/**
 * Harici ses dosyasına ihtiyaç duymadan Web Audio API ile sakin gece sürüşü
 * ses ortamı üretir: motor uğultusu, yol rüzgarı, gece yağmuru, silecek ve tık sesleri.
 * Discord/MicUp sohbetini bastırmayacak yumuşak ses seviyeleriyle tasarlanmıştır.
 */
export class AmbientAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;

  private roadFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;

  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private sharedNoiseBuffer: AudioBuffer | null = null;

  public muted = false;
  public volume = 0.75;
  private started = false;

  constructor() {
    try {
      const saved = window.localStorage.getItem('chill_drive_volume');
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          this.volume = Math.max(0, Math.min(1, parsed));
          this.muted = this.volume <= 0.001;
        }
      }
    } catch {
      // localStorage erişilemezse varsayılan %75
    }
  }

  private getEffectiveGain(): number {
    return this.muted ? 0 : this.volume * 0.55;
  }

  setVolume(vol: number): void {
    const clamped = Math.max(0, Math.min(1, vol));
    this.volume = clamped;
    this.muted = clamped <= 0.001;
    try {
      window.localStorage.setItem('chill_drive_volume', clamped.toFixed(2));
    } catch {
      // yoksay
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.linearRampToValueAtTime(this.getEffectiveGain(), now + 0.06);
    }
  }

  /**
   * İlk kullanıcı etkileşiminde (buton tıklaması vb.) ses motorunu güvenli şekilde başlatır.
   */
  unlock(): void {
    if (this.started) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.getEffectiveGain();
    master.connect(ctx.destination);
    this.masterGain = master;

    // 1. Yumuşak motor uğultusu
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 160;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.045;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 54;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = 27;

    osc.connect(engineFilter);
    subOsc.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);
    osc.start();
    subOsc.start();

    this.engineOsc = osc;
    this.engineSubOsc = subOsc;
    this.engineGain = engineGain;

    // Ortak gürültü tamponu (yol + yağmur + cam kayma + silecek — sıfır çalışma zamanı tahsisi!)
    const noiseBuffer = this.createNoiseBuffer(ctx, 3);
    this.sharedNoiseBuffer = noiseBuffer;

    // 2. Asfalt & rüzgar sesi
    const roadSource = ctx.createBufferSource();
    roadSource.buffer = noiseBuffer;
    roadSource.loop = true;

    const roadFilter = ctx.createBiquadFilter();
    roadFilter.type = 'lowpass';
    roadFilter.frequency.value = 240;

    const roadGain = ctx.createGain();
    roadGain.gain.value = 0.0;

    roadSource.connect(roadFilter);
    roadFilter.connect(roadGain);
    roadGain.connect(master);
    roadSource.start();

    this.roadFilter = roadFilter;
    this.roadGain = roadGain;

    // 3. Kabin içi sakin gece yağmuru
    const rainSource = ctx.createBufferSource();
    rainSource.buffer = noiseBuffer;
    rainSource.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'bandpass';
    rainFilter.frequency.value = 950;
    rainFilter.Q.value = 0.6;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.045;

    rainSource.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);
    rainSource.start();

    this.rainFilter = rainFilter;
    this.rainGain = rainGain;

    this.started = true;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.muted && this.volume <= 0.01) {
      this.volume = 0.65;
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.linearRampToValueAtTime(this.getEffectiveGain(), now + 0.12);
    }
    return this.muted;
  }

  update(speedKmh: number, rpmNorm: number, raining: boolean, _anyWindowOpen: boolean): void {
    if (!this.started || !this.ctx) return;

    const now = this.ctx.currentTime;
    const speedNorm = Math.min(1, speedKmh / 120);
    const rpm = Math.max(0.12, Math.min(1, rpmNorm));

    // Üst viteslerde devir düşünce motor sesi sakin, yumuşak ve alçak tonlu olur
    if (this.engineOsc && this.engineSubOsc && this.engineGain) {
      const baseFreq = 40 + rpm * 64;
      this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.1);
      this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.1);
      this.engineGain.gain.setTargetAtTime(0.032 + rpm * 0.044, now, 0.14);
    }

    // Cam açıldığında araç sesi değişmez; daima dengeli, sakin kabin akustiği korunur
    if (this.roadFilter && this.roadGain) {
      const targetFreq = 190 + speedNorm * 240;
      const targetVol = speedNorm * 0.055;
      this.roadFilter.frequency.setTargetAtTime(targetFreq, now, 0.15);
      this.roadGain.gain.setTargetAtTime(targetVol, now, 0.15);
    }

    if (this.rainFilter && this.rainGain) {
      const targetRainVol = raining ? 0.05 : 0;
      this.rainFilter.frequency.setTargetAtTime(920, now, 0.2);
      this.rainGain.gain.setTargetAtTime(targetRainVol, now, 0.25);
    }
  }

  /**
   * Cam indirme / kaldırma anında hafif, gerçekçi elektrikli cam motoru & cam kayma sesi.
   */
  playWindowSlide(opening: boolean): void {
    if (!this.started || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Çok hafif cam motoru uğultusu
    const motorOsc = this.ctx.createOscillator();
    const motorGain = this.ctx.createGain();
    motorOsc.type = 'sine';
    motorOsc.frequency.setValueAtTime(opening ? 155 : 138, now);
    motorOsc.frequency.linearRampToValueAtTime(opening ? 132 : 162, now + 0.42);

    motorGain.gain.setValueAtTime(0.001, now);
    motorGain.gain.linearRampToValueAtTime(0.026, now + 0.06);
    motorGain.gain.setValueAtTime(0.024, now + 0.34);
    motorGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    motorOsc.connect(motorGain);
    motorGain.connect(this.masterGain);
    motorOsc.start(now);
    motorOsc.stop(now + 0.46);

    // 2. İnce cam fitili kayma hışırtısı (hazır sharedNoiseBuffer — ana thread'de sıfır buffer üretimi!)
    if (!this.sharedNoiseBuffer) return;
    const slideSrc = this.ctx.createBufferSource();
    slideSrc.buffer = this.sharedNoiseBuffer;
    slideSrc.loop = true;
    const slideFilter = this.ctx.createBiquadFilter();
    slideFilter.type = 'bandpass';
    slideFilter.frequency.setValueAtTime(opening ? 760 : 880, now);
    slideFilter.Q.value = 2.4;

    const slideGain = this.ctx.createGain();
    slideGain.gain.setValueAtTime(0.001, now);
    slideGain.gain.linearRampToValueAtTime(0.024, now + 0.08);
    slideGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    slideSrc.connect(slideFilter);
    slideFilter.connect(slideGain);
    slideGain.connect(this.masterGain);
    const offset = Math.random() * Math.max(0.1, this.sharedNoiseBuffer.duration - 0.5);
    slideSrc.start(now, offset, 0.44);
  }

  playSoftBump(strength: number): void {
    if (!this.started || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);

    const vol = Math.min(0.24, 0.08 + strength * 0.16);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playClick(): void {
    if (!this.started || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.04);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playWiperSwoosh(): void {
    if (!this.started || !this.ctx || !this.masterGain || this.muted || !this.sharedNoiseBuffer) return;
    const now = this.ctx.currentTime;

    const source = this.ctx.createBufferSource();
    source.buffer = this.sharedNoiseBuffer;
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.linearRampToValueAtTime(580, now + 0.16);
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.055, now + 0.1);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    const offset = Math.random() * Math.max(0.1, this.sharedNoiseBuffer.duration - 0.4);
    source.start(now, offset, 0.34);
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Yumuşak kahverengi/pembe karışımlı gürültü
      lastOut = (lastOut + 0.08 * white) / 1.08;
      data[i] = lastOut * 2.4;
    }
    return buffer;
  }
}

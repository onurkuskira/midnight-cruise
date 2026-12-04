import * as THREE from 'three';
import type {
  CockpitState,
  PlayerState,
  RestStopState,
  RoomMusicState,
  VehicleTelemetry,
} from '../shared/types.ts';

interface SpotifyTrack {
  title: string;
  artist: string;
  durationSec: number;
  gradA: string;
  gradB: string;
  artPrimary: string;
  artAccent: string;
  ambientHex: number;
  badgeText: string;
}

const PLAYLIST: SpotifyTrack[] = [
  {
    title: 'Violet Boulevard',
    artist: 'Midnight Palms · City Twilight',
    durationSec: 234,
    gradA: '#4c1d95',
    gradB: '#121212',
    artPrimary: '#7c3aed',
    artAccent: '#f472b6',
    ambientHex: 0xa855f7,
    badgeText: 'LA',
  },
  {
    title: 'Purple Dusk Overpass',
    artist: 'Velvet Highway · Late Cruise',
    durationSec: 218,
    gradA: '#6b1d45',
    gradB: '#121212',
    artPrimary: '#db2777',
    artAccent: '#fda4af',
    ambientHex: 0xec4899,
    badgeText: 'FM',
  },
  {
    title: 'Alpine Pine Echoes',
    artist: 'Nordic Ridge · Night Drive',
    durationSec: 256,
    gradA: '#1e3a6b',
    gradB: '#121212',
    artPrimary: '#2563eb',
    artAccent: '#93c5fd',
    ambientHex: 0x60a5fa,
    badgeText: 'MT',
  },
  {
    title: 'Emerald Forest Session',
    artist: 'Chill Drive Collective',
    durationSec: 204,
    gradA: '#114232',
    gradB: '#121212',
    artPrimary: '#1DB954',
    artAccent: '#86efac',
    ambientHex: 0x1db954,
    badgeText: 'CD',
  },
];

/**
 * Canlı gösterge paneli + Spotify tasarım dilinde (#121212 / #181818 / #1DB954)
 * tam çerçeve CarPlay ekranı (dinamik albüm gradyanı, Spotify Jam rozetleri ve akıcı ilerleme çubuğu).
 */
export class DashboardDisplay {
  public readonly rpmTexture: THREE.CanvasTexture;
  public readonly speedTexture: THREE.CanvasTexture;
  public readonly tripTexture: THREE.CanvasTexture;
  public readonly centerTexture: THREE.CanvasTexture;

  private readonly rpmCanvas: HTMLCanvasElement;
  private readonly rpmCtx: CanvasRenderingContext2D;
  private readonly speedCanvas: HTMLCanvasElement;
  private readonly speedCtx: CanvasRenderingContext2D;
  private readonly tripCanvas: HTMLCanvasElement;
  private readonly tripCtx: CanvasRenderingContext2D;
  private readonly centerCanvas: HTMLCanvasElement;
  private readonly centerCtx: CanvasRenderingContext2D;

  private dialRedrawTimer = 0;
  private carplayRedrawTimer = 0;
  private lastRpmDrawn = -1;
  private lastSpeedDrawn = -1;
  private lastHeadlightKey = '';
  private lastTripKey = '';
  private lastCarplayKey = '';
  private trackIndex = 0;
  private trackElapsed = 54;
  private readonly coverCache = new Map<string, HTMLImageElement>();
  private readonly coverLoading = new Set<string>();

  constructor() {
    this.rpmCanvas = this.createCanvas(256, 256);
    this.rpmCtx = this.rpmCanvas.getContext('2d')!;
    this.rpmTexture = new THREE.CanvasTexture(this.rpmCanvas);
    this.rpmTexture.colorSpace = THREE.SRGBColorSpace;
    this.rpmTexture.generateMipmaps = false;
    this.rpmTexture.minFilter = THREE.LinearFilter;

    this.speedCanvas = this.createCanvas(256, 256);
    this.speedCtx = this.speedCanvas.getContext('2d')!;
    this.speedTexture = new THREE.CanvasTexture(this.speedCanvas);
    this.speedTexture.colorSpace = THREE.SRGBColorSpace;
    this.speedTexture.generateMipmaps = false;
    this.speedTexture.minFilter = THREE.LinearFilter;

    this.tripCanvas = this.createCanvas(220, 160);
    this.tripCtx = this.tripCanvas.getContext('2d')!;
    this.tripTexture = new THREE.CanvasTexture(this.tripCanvas);
    this.tripTexture.colorSpace = THREE.SRGBColorSpace;
    this.tripTexture.generateMipmaps = false;
    this.tripTexture.minFilter = THREE.LinearFilter;

    this.centerCanvas = this.createCanvas(768, 384);
    this.centerCtx = this.centerCanvas.getContext('2d')!;
    this.centerTexture = new THREE.CanvasTexture(this.centerCanvas);
    this.centerTexture.colorSpace = THREE.SRGBColorSpace;
    this.centerTexture.generateMipmaps = false;
    this.centerTexture.minFilter = THREE.LinearFilter;
  }

  nextTrack(): void {
    this.trackIndex = (this.trackIndex + 1) % PLAYLIST.length;
    this.trackElapsed = 0;
    this.lastCarplayKey = '';
  }

  getCurrentAmbientHex(): number {
    return PLAYLIST[this.trackIndex].ambientHex;
  }

  update(
    dt: number,
    _elapsed: number,
    telemetry: VehicleTelemetry,
    cockpit: CockpitState,
    nightHour: number,
    restStop: RestStopState | null,
    raining: boolean,
    zoneLabel = 'Gece Şehri',
    players: PlayerState[] = [],
    liveMusic: RoomMusicState | null = null,
    serverNowMs = Date.now(),
  ): void {
    const track = PLAYLIST[this.trackIndex];
    if (!liveMusic?.current) {
      this.trackElapsed += dt;
      if (this.trackElapsed >= track.durationSec) {
        this.nextTrack();
      }
    }

    // 1. Kadranlar (RPM + Hız) en fazla 12 Hz ve yalnızca anlamlı değişimde çizilir (mipmaps kapalı -> 0 GPU takılması)
    this.dialRedrawTimer += dt;
    if (this.dialRedrawTimer >= 0.085) {
      this.dialRedrawTimer = 0;
      const hlKey = `${cockpit.headlights}_${cockpit.flashing ? 1 : 0}`;
      if (Math.abs(telemetry.rpmNorm - this.lastRpmDrawn) >= 0.008 || hlKey !== this.lastHeadlightKey) {
        this.lastRpmDrawn = telemetry.rpmNorm;
        this.lastHeadlightKey = hlKey;
        this.drawRpmDial(telemetry.rpmNorm, cockpit);
      }
      if (Math.abs(telemetry.speedKmh - this.lastSpeedDrawn) >= 0.4) {
        this.lastSpeedDrawn = telemetry.speedKmh;
        this.drawSpeedDial(telemetry.speedKmh);
      }
      const tripKey = `${Math.round(telemetry.speedKmh)}_${telemetry.gear}_${telemetry.transmission}_${telemetry.cruiseControl ? 1 : 0}_${hlKey}`;
      if (tripKey !== this.lastTripKey) {
        this.lastTripKey = tripKey;
        this.drawTripScreen(telemetry, cockpit);
      }
    }

    // 2. 768x384 CarPlay ekranı 2 Hz (0.5 sn) veya durum değişiminde güncellenir (GPU yükünü %90+ düşürür!)
    this.carplayRedrawTimer += dt;
    const liveKey = liveMusic?.current
      ? `${liveMusic.current.uri}_${liveMusic.isPlaying ? 1 : 0}_${liveMusic.queue.length}_${liveMusic.carplayEditorName || ''}_${Math.floor(this.computeLiveElapsedSec(liveMusic, serverNowMs))}`
      : `demo_${this.trackIndex}_${liveMusic?.carplayEditorName || ''}_${Math.floor(this.trackElapsed)}`;
    const carplayStateKey = `${liveKey}_${zoneLabel}_${raining ? 1 : 0}_${players.length}_${restStop?.approaching ? 1 : 0}`;
    if (this.carplayRedrawTimer >= 0.5 || carplayStateKey !== this.lastCarplayKey) {
      this.carplayRedrawTimer = 0;
      this.lastCarplayKey = carplayStateKey;
      this.drawSpotifyCarPlay(
        telemetry,
        restStop,
        nightHour,
        raining,
        zoneLabel,
        players,
        liveMusic,
        serverNowMs,
      );
    }
  }

  private computeLiveElapsedSec(music: RoomMusicState, serverNowMs: number): number {
    if (!music.current) return 0;
    const rawMs = music.isPlaying
      ? music.positionMs + Math.max(0, serverNowMs - music.updatedAtServerMs)
      : music.positionMs;
    return Math.max(0, Math.min(music.current.durationMs, rawMs)) / 1000;
  }

  private getCoverImage(url: string): HTMLImageElement | null {
    if (!url) return null;
    const cached = this.coverCache.get(url);
    if (cached) return cached;
    if (this.coverLoading.has(url)) return null;

    this.coverLoading.add(url);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.coverLoading.delete(url);
      this.coverCache.set(url, img);
      this.lastCarplayKey = '';
    };
    img.onerror = () => {
      this.coverLoading.delete(url);
    };
    img.src = url;
    return null;
  }

  private drawRpmDial(rpmNorm: number, cockpit: CockpitState): void {
    const ctx = this.rpmCtx;
    const cx = 128;
    const cy = 128;
    const r = 114;

    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, 256, 256);

    const grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, r);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#05070c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    const startA = Math.PI * 0.78;
    const endA = Math.PI * 2.22;

    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, startA + (endA - startA) * 0.81, endA);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 6;
    ctx.stroke();

    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const a = startA + t * (endA - startA);
      const isRed = i >= 7;
      this.drawTick(ctx, cx, cy, r - 8, r - 22, a, isRed ? '#ef4444' : '#e2e8f0', 2.6);

      const tx = cx + Math.cos(a) * (r - 38);
      const ty = cy + Math.sin(a) * (r - 38);
      ctx.fillStyle = isRed ? '#f87171' : '#f1f5f9';
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i), tx, ty);

      if (i < 8) {
        const subA = startA + ((i + 0.5) / 8) * (endA - startA);
        this.drawTick(ctx, cx, cy, r - 8, r - 15, subA, '#64748b', 1.4);
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('RPM x1000', cx, cy + 44);

    if (cockpit.headlights !== 'off' || cockpit.flashing) {
      ctx.fillStyle = cockpit.headlights === 'high' || cockpit.flashing ? '#60a5fa' : '#1DB954';
      ctx.font = 'bold 12px system-ui, sans-serif';
      ctx.fillText(cockpit.headlights === 'high' || cockpit.flashing ? '≡D' : '●D', cx, cy + 70);
    }

    const needleAngle = startA + Math.max(0.04, Math.min(1, rpmNorm)) * (endA - startA);
    this.drawNeedle(ctx, cx, cy, r - 26, needleAngle, '#38bdf8');
    this.rpmTexture.needsUpdate = true;
  }

  private drawSpeedDial(speedKmh: number): void {
    const ctx = this.speedCtx;
    const cx = 128;
    const cy = 128;
    const r = 114;

    ctx.fillStyle = '#070a10';
    ctx.fillRect(0, 0, 256, 256);

    const grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, r);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#05070c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    const startA = Math.PI * 0.78;
    const endA = Math.PI * 2.22;
    const maxVal = 200;

    for (let v = 0; v <= maxVal; v += 20) {
      const t = v / maxVal;
      const a = startA + t * (endA - startA);
      this.drawTick(ctx, cx, cy, r - 8, r - 21, a, '#e2e8f0', 2.4);

      if (v % 40 === 0 || v === 200) {
        const tx = cx + Math.cos(a) * (r - 39);
        const ty = cy + Math.sin(a) * (r - 39);
        ctx.fillStyle = '#f1f5f9';
        ctx.font = '600 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(v), tx, ty);
      }

      if (v < maxVal) {
        const subA = startA + ((v + 10) / maxVal) * (endA - startA);
        this.drawTick(ctx, cx, cy, r - 8, r - 15, subA, '#64748b', 1.2);
      }
    }

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('KM/H', cx, cy + 44);

    const ratio = Math.min(1, speedKmh / maxVal);
    const needleAngle = startA + ratio * (endA - startA);
    this.drawNeedle(ctx, cx, cy, r - 26, needleAngle, '#38bdf8');
    this.speedTexture.needsUpdate = true;
  }

  private drawTripScreen(telemetry: VehicleTelemetry, cockpit: CockpitState): void {
    const ctx = this.tripCtx;
    const w = this.tripCanvas.width;
    const h = this.tripCanvas.height;

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0a1c3a');
    bg.addColorStop(1, '#050b18');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(96, 165, 250, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    ctx.textAlign = 'center';
    ctx.fillStyle = telemetry.cruiseControl ? '#1DB954' : '#93c5fd';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillText(
      telemetry.cruiseControl
        ? 'CRUISE AKTİF'
        : telemetry.transmission === 'manual'
          ? 'MANUEL 5+N'
          : 'OTOMATİK',
      w / 2,
      24,
    );

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 46px system-ui, sans-serif';
    ctx.fillText(String(Math.round(telemetry.speedKmh)), w / 2, 72);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('KM/H', w / 2, 91);

    // Vites göstergesi + sakin manuel vites ipucu
    const gearText =
      telemetry.transmission === 'manual'
        ? telemetry.gear === 0
          ? 'N'
          : `M${telemetry.gear}`
        : telemetry.stoppedAtRestStop || telemetry.gear === 0
          ? 'P'
          : `D${telemetry.gear}`;

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 18px system-ui, sans-serif';
    let shiftHint = '';
    if (telemetry.transmission === 'manual') {
      if (telemetry.rpmNorm > 0.72 && telemetry.gear > 0 && telemetry.gear < 5) shiftHint = ' ↑';
      else if (telemetry.gear > 1 && telemetry.speedKmh < telemetry.gear * 11) shiftHint = ' ↓';
    }
    ctx.fillText(`[ ${gearText} ]${shiftHint}`, w / 2, 122);

    ctx.fillStyle = '#60a5fa';
    ctx.font = '12px monospace';
    ctx.fillText(
      `${(59257 + telemetry.distanceKm).toFixed(1)} km${cockpit.wipersOn ? ' · SİL' : ''}`,
      w / 2,
      146,
    );

    this.tripTexture.needsUpdate = true;
  }

  private drawSpotifyCarPlay(
    telemetry: VehicleTelemetry,
    restStop: RestStopState | null,
    nightHour: number,
    raining: boolean,
    zoneLabel: string,
    players: PlayerState[],
    liveMusic: RoomMusicState | null = null,
    serverNowMs = Date.now(),
  ): void {
    const ctx = this.centerCtx;
    const w = this.centerCanvas.width; // 768
    const h = this.centerCanvas.height; // 384
    const hasLive = Boolean(liveMusic?.current);
    const liveCur = liveMusic?.current ?? null;
    const track = PLAYLIST[this.trackIndex];
    const nextTrack1 = PLAYLIST[(this.trackIndex + 1) % PLAYLIST.length];
    const nextTrack2 = PLAYLIST[(this.trackIndex + 2) % PLAYLIST.length];
    const displayTitle = liveCur ? liveCur.title : track.title;
    const displayArtist = liveCur ? `${liveCur.artist} · ${liveCur.addedBy}` : track.artist;
    const displayDurationSec = liveCur ? Math.max(1, liveCur.durationMs / 1000) : track.durationSec;
    const displayElapsedSec =
      liveCur && liveMusic ? this.computeLiveElapsedSec(liveMusic, serverNowMs) : this.trackElapsed;
    const displayPlaying = liveCur && liveMusic ? liveMusic.isPlaying : true;
    const liveCoverImg = liveCur ? this.getCoverImage(liveCur.albumArtUrl) : null;

    // 1. Spotify Encore #121212 temel tuval + albüm kapağından beslenen dinamik arka plan gradyanı
    ctx.fillStyle = '#121212';
    ctx.fillRect(0, 0, w, h);

    const bgGrad = ctx.createLinearGradient(60, 0, w, h);
    bgGrad.addColorStop(0, track.gradA);
    bgGrad.addColorStop(0.5, '#181818');
    bgGrad.addColorStop(1, '#121212');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(60, 0, w - 60, h);

    // 2. Sol CarPlay İnce Dock Çubuğu (#0a0a0a)
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, 60, h);
    ctx.strokeStyle = '#282828';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(60, 0);
    ctx.lineTo(60, h);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.formatHour(nightHour), 30, 34);
    ctx.fillStyle = '#b3b3b3';
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    ctx.fillText('5G', 30, 52);

    // Chill Drive #1ed760 direksiyon simgesi
    ctx.fillStyle = '#1ed760';
    ctx.beginPath();
    ctx.arc(30, 118, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0a0a0a';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(30, 118, 9.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(21, 118);
    ctx.lineTo(39, 118);
    ctx.moveTo(30, 118);
    ctx.lineTo(30, 127);
    ctx.stroke();

    // Dock alt ikonları (Rota, Sıra, Jam)
    const dockColors = ['#c084fc', '#e5e5e5', '#1ed760'];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = '#1f1f1f';
      ctx.beginPath();
      ctx.roundRect(14, 164 + i * 50, 32, 32, 10);
      ctx.fill();
      ctx.fillStyle = dockColors[i];
      ctx.beginPath();
      ctx.arc(30, 180 + i * 50, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Sol Kart: Aktif Rota Haritası + Canlı Spotify "SIRADA" (Queue) Kartı (#181818)
    const navX = 76;
    const navY = 18;
    const navW = 242;
    const navH = h - 36;

    ctx.fillStyle = 'rgba(24, 24, 24, 0.94)';
    ctx.beginPath();
    ctx.roundRect(navX, navY, navW, navH, 18);
    ctx.fill();
    ctx.strokeStyle = '#282828';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Mini rota haritası (üst bölüm)
    const mapX = navX + 14;
    const mapY = navY + 14;
    const mapW = navW - 28;
    const mapH = 122;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(mapX, mapY, mapW, mapH, 12);
    ctx.clip();

    ctx.fillStyle = '#11131b';
    ctx.fillRect(mapX, mapY, mapW, mapH);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1.4;
    const scroll = (telemetry.distanceKm * 180) % 34;
    for (let y = mapY + scroll; y < mapY + mapH; y += 34) {
      ctx.beginPath();
      ctx.moveTo(mapX, y);
      ctx.lineTo(mapX + mapW, y - 8);
      ctx.stroke();
    }
    for (let x = mapX + 36; x < mapX + mapW; x += 50) {
      ctx.beginPath();
      ctx.moveTo(x, mapY);
      ctx.lineTo(x + 12, mapY + mapH);
      ctx.stroke();
    }

    ctx.strokeStyle = zoneLabel.includes('Dağ') || zoneLabel.includes('Orman') ? '#1ed760' : '#c084fc';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(mapX + mapW * 0.5, mapY + mapH);
    ctx.quadraticCurveTo(mapX + mapW * 0.57, mapY + mapH * 0.45, mapX + mapW * 0.46, mapY);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(mapX + mapW * 0.5, mapY + mapH * 0.6);
    ctx.lineTo(mapX + mapW * 0.5 - 7, mapY + mapH * 0.6 + 14);
    ctx.lineTo(mapX + mapW * 0.5 + 7, mapY + mapH * 0.6 + 14);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 15px Inter, system-ui, sans-serif';
    ctx.fillText(zoneLabel.slice(0, 22), navX + 14, navY + 158);

    ctx.fillStyle = restStop?.approaching ? '#1ed760' : '#b3b3b3';
    ctx.font = '500 12px Inter, system-ui, sans-serif';
    ctx.fillText(
      restStop?.approaching
        ? `Mola · ${Math.max(0, Math.round(restStop.distanceMeters))} m`
        : `${telemetry.distanceKm.toFixed(1)} km · ${raining ? '14°C' : '21°C'} · Cabrio`,
      navX + 14,
      navY + 178,
    );

    // Ayırıcı çizgi + Canlı "SIRADA" (Spotify Queue) listesi
    ctx.strokeStyle = '#282828';
    ctx.beginPath();
    ctx.moveTo(navX + 14, navY + 194);
    ctx.lineTo(navX + navW - 14, navY + 194);
    ctx.stroke();

    ctx.fillStyle = '#b3b3b3';
    ctx.font = '700 10.5px Inter, system-ui, sans-serif';
    ctx.fillText('SIRADA · ÇALMA LİSTESİ', navX + 14, navY + 214);

    const liveQueue = liveMusic?.queue || [];
    const queueItems = hasLive
      ? liveQueue.slice(0, 2).map((q, idx) => ({
          title: q.title,
          artist: q.artist,
          artPrimary: idx === 0 ? '#1db954' : '#7c3aed',
          badgeText: String(idx + 1),
        }))
      : [nextTrack1, nextTrack2];
    if (queueItems.length === 0) {
      ctx.fillStyle = '#8b8b8b';
      ctx.font = '500 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Sırada parça yok · J ile ekle', navX + 14, navY + 244);
    } else {
      queueItems.forEach((qt, qi) => {
        const qy = navY + 226 + qi * 54;
        ctx.fillStyle = '#1f1f1f';
        ctx.beginPath();
        ctx.roundRect(navX + 14, qy, navW - 28, 44, 10);
        ctx.fill();

        ctx.fillStyle = qt.artPrimary;
        ctx.beginPath();
        ctx.roundRect(navX + 22, qy + 8, 28, 28, 6);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 10px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(qt.badgeText, navX + 36, qy + 26);

        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 12.5px Inter, system-ui, sans-serif';
        ctx.fillText(qt.title.slice(0, 18), navX + 58, qy + 20);
        ctx.fillStyle = '#b3b3b3';
        ctx.font = '11px Inter, system-ui, sans-serif';
        ctx.fillText(qt.artist.split('·')[0].trim().slice(0, 20), navX + 58, qy + 36);
      });
    }

    // 4. Sağ Ana Kart: Spotify Now Playing + Canlı Equalizer + Jam Katılımcıları
    const spX = 334;
    const spY = 18;
    const spW = w - spX - 18;
    const spH = h - 36;

    const cardGrad = ctx.createLinearGradient(spX, spY, spX, spY + spH);
    cardGrad.addColorStop(0, 'rgba(38, 38, 38, 0.72)');
    cardGrad.addColorStop(1, 'rgba(18, 18, 18, 0.96)');
    ctx.fillStyle = cardGrad;
    ctx.beginPath();
    ctx.roundRect(spX, spY, spW, spH, 18);
    ctx.fill();
    ctx.strokeStyle = '#282828';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Üst Spotify Jam canlı oturum hapı + dinleyici avatarları
    const listenerCount = Math.max(1, players.length);
    ctx.fillStyle = 'rgba(30, 215, 96, 0.16)';
    ctx.beginPath();
    ctx.roundRect(spX + 18, spY + 16, 178, 28, 14);
    ctx.fill();
    ctx.fillStyle = '#1ed760';
    ctx.beginPath();
    ctx.arc(spX + 33, spY + 30, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Chill Drive · ${listenerCount} kişi`, spX + 46, spY + 34);

    // Mini QR/Jam katılım ikonu + üst üste binmiş katılımcı avatarları
    const shownPlayers = players.slice(0, 4);
    if (shownPlayers.length === 0) {
      this.drawJamAvatar(ctx, spX + spW - 30, spY + 30, '#1ed760', 'S');
    } else {
      shownPlayers.forEach((p, idx) => {
        const ax = spX + spW - 28 - idx * 24;
        this.drawJamAvatar(ctx, ax, spY + 30, p.avatarColor, (p.name[0] || 'Y').toUpperCase());
      });
    }

    // Yuvarlatılmış Kare Albüm Kapağı (116x116) — Gerçek Spotify kapağı yüklüyse doğrudan çizilir!
    const artX = spX + 18;
    const artY = spY + 62;
    const artSize = 116;
    if (liveCoverImg) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(artX, artY, artSize, artSize, 14);
      ctx.clip();
      ctx.drawImage(liveCoverImg, artX, artY, artSize, artSize);
      ctx.restore();
    } else {
      const artG = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
      artG.addColorStop(0, hasLive ? '#1db954' : track.artPrimary);
      artG.addColorStop(1, '#121212');
      ctx.fillStyle = artG;
      ctx.beginPath();
      ctx.roundRect(artX, artY, artSize, artSize, 14);
      ctx.fill();

      ctx.fillStyle = hasLive ? '#86efac' : track.artAccent;
      ctx.beginPath();
      ctx.arc(artX + artSize * 0.5, artY + artSize * 0.44, 27, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(18,18,18,0.68)';
      ctx.fillRect(artX + 14, artY + artSize * 0.52, artSize - 28, 38);
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 18px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(hasLive ? 'SP' : track.badgeText, artX + artSize * 0.5, artY + artSize * 0.74);
    }

    // Parça başlığı + canlı 3 çubuklu yeşil Spotify equalizer
    const tx = artX + artSize + 18;
    const titleStr = displayTitle.length > 19 ? `${displayTitle.slice(0, 18)}…` : displayTitle;
    const artistStr = displayArtist.length > 28 ? `${displayArtist.slice(0, 27)}…` : displayArtist;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 22px Inter, system-ui, sans-serif';
    ctx.fillText(titleStr, tx, artY + 34);

    ctx.fillStyle = '#b3b3b3';
    ctx.font = '500 14px Inter, system-ui, sans-serif';
    ctx.fillText(artistStr, tx, artY + 60);

    // Canlı yeşil equalizer çubukları
    ctx.fillStyle = '#1ed760';
    const eqHeights = displayPlaying
      ? [
          8 + Math.abs(Math.sin(displayElapsedSec * 5.2)) * 10,
          6 + Math.abs(Math.sin(displayElapsedSec * 6.8 + 1.2)) * 12,
          7 + Math.abs(Math.cos(displayElapsedSec * 4.5 + 2.1)) * 10,
        ]
      : [4, 4, 4];
    eqHeights.forEach((eh, ei) => {
      ctx.beginPath();
      ctx.roundRect(tx + ei * 7, artY + 102 - eh, 4.5, eh, 2);
      ctx.fill();
    });

    ctx.fillStyle = '#1ed760';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    const editorHint = liveMusic?.carplayEditorName
      ? `CarPlay: ${liveMusic.carplayEditorName.slice(0, 12)}`
      : hasLive
        ? displayPlaying
          ? 'Spotify Canlı · J: Müzik'
          : 'Duraklatıldı · J: Müzik'
        : 'J: Spotify Bağla · P: Sonraki';
    ctx.fillText(editorHint, tx + 28, artY + 99);

    // Akıcı Spotify İlerleme Çubuğu
    const barX = spX + 20;
    const barY = spY + 210;
    const barW = spW - 40;
    const progress = Math.min(1, displayElapsedSec / displayDurationSec);

    ctx.fillStyle = '#3e3e3e';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, 6, 3);
    ctx.fill();

    ctx.fillStyle = '#1ed760';
    ctx.beginPath();
    ctx.roundRect(barX, barY, Math.max(10, barW * progress), 6, 3);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(barX + barW * progress, barY + 3, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#b3b3b3';
    ctx.font = '600 12px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(this.formatSec(displayElapsedSec), barX, barY + 24);
    ctx.textAlign = 'right';
    ctx.fillText(this.formatSec(displayDurationSec), barX + barW, barY + 24);

    // Alt Otomotiv HMI Kontrolleri + Canlı Vites/RPM Hapı
    const ctrlY = spY + 286;
    const ctrlX = spX + spW / 2;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ctrlX, ctrlY, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#121212';
    if (displayPlaying) {
      ctx.fillRect(ctrlX - 7, ctrlY - 8, 4.5, 16);
      ctx.fillRect(ctrlX + 2.5, ctrlY - 8, 4.5, 16);
    } else {
      ctx.beginPath();
      ctx.moveTo(ctrlX - 5, ctrlY - 8);
      ctx.lineTo(ctrlX + 9, ctrlY);
      ctx.lineTo(ctrlX - 5, ctrlY + 8);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#b3b3b3';
    ctx.font = '22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('⏮', ctrlX - 66, ctrlY + 7);
    ctx.fillText('⏭', ctrlX + 66, ctrlY + 7);

    // Sol alt köşede zarif manuel vites / devir özeti
    const gearLbl =
      telemetry.transmission === 'manual'
        ? telemetry.gear === 0
          ? 'N'
          : `M${telemetry.gear}`
        : `D${telemetry.gear}`;
    const rpmVal = (0.8 + telemetry.rpmNorm * 5.2).toFixed(1);
    ctx.fillStyle = '#1f1f1f';
    ctx.beginPath();
    ctx.roundRect(spX + 18, ctrlY - 14, 110, 28, 14);
    ctx.fill();
    ctx.fillStyle = '#1ed760';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${gearLbl} · ${rpmVal}k RPM`, spX + 73, ctrlY + 4);

    this.centerTexture.needsUpdate = true;
  }

  private drawJamAvatar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    color: string,
    letter: string,
  ): void {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#121212';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(letter, cx, cy + 4);
  }

  private drawTick(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rOuter: number,
    rInner: number,
    angle: number,
    color: string,
    width: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * rInner, cy + Math.sin(angle) * rInner);
    ctx.lineTo(cx + Math.cos(angle) * rOuter, cy + Math.sin(angle) * rOuter);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  private drawNeedle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    length: number,
    angle: number,
    color: string,
  ): void {
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(angle) * 14, cy - Math.sin(angle) * 14);
    ctx.lineTo(cx + Math.cos(angle) * length, cy + Math.sin(angle) * length);
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private createCanvas(w: number, h: number): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  private formatHour(hour: number): string {
    const normalized = ((hour % 24) + 24) % 24;
    const h = Math.floor(normalized);
    const m = Math.round((normalized - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m === 60 ? 0 : m).padStart(2, '0')}`;
  }

  private formatSec(totalSec: number): string {
    const s = Math.max(0, Math.floor(totalSec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }
}

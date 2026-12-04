import type { RoomMusicState } from '../shared/types.ts';
import type { SpotifyAuth } from './SpotifyAuth.ts';

interface SpotifySdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(event: string, cb: (payload: unknown) => void): boolean;
  getCurrentState(): Promise<{
    paused: boolean;
    position: number;
    duration: number;
    track_window?: { current_track?: { uri?: string } };
  } | null>;
  setVolume(volume: number): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(positionMs: number): Promise<void>;
  activateElement?(): Promise<void>;
}

interface SpotifySdkGlobal {
  Player: new (options: {
    name: string;
    getOAuthToken: (cb: (token: string) => void) => void;
    volume: number;
  }) => SpotifySdkPlayer;
}

declare global {
  interface Window {
    Spotify?: SpotifySdkGlobal;
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

const STORAGE_VOL = 'chilldrive_spotify_vol';

/**
 * Spotify Web Playback SDK sarmalayıcısı + Çok Oyunculu Milisaniye Senkron Motoru:
 * - Tarayıcıyı "Midnight Cruise CarPlay" Spotify cihazı olarak kaydeder.
 * - Sunucudan gelen RoomMusicState ile tüm oyuncuların aynı şarkıyı aynı saniyede çalmasını sağlar.
 * - 4 saniyede bir hafif kayma (drift) kontrolü yapar; yalnızca >1.3 sn farkta seek atar.
 */
export class SpotifyPlayer {
  private readonly auth: SpotifyAuth;
  private player: SpotifySdkPlayer | null = null;
  private sdkLoadPromise: Promise<void> | null = null;
  private deviceId: string | null = null;
  private connecting = false;
  private lastSyncedUri: string | null = null;
  private lastSyncedPlaying = false;
  private lastSyncedUpdatedMs = 0;
  private lastRoomMusic: RoomMusicState | null = null;
  private getServerNowMs: () => number = () => Date.now();
  private driftTimer: number | null = null;
  private statusListeners = new Set<() => void>();

  public volume = 0.45;
  public statusText = 'Bağlı değil';
  public errorText: string | null = null;

  constructor(auth: SpotifyAuth) {
    this.auth = auth;
    try {
      const saved = window.localStorage.getItem(STORAGE_VOL);
      if (saved !== null) {
        const n = Number(saved);
        if (Number.isFinite(n)) this.volume = Math.max(0, Math.min(1, n));
      }
    } catch {
      // yoksay
    }
  }

  get isReady(): boolean {
    return Boolean(this.deviceId && this.player);
  }

  onStatusChange(cb: () => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  private emitStatus(): void {
    for (const cb of this.statusListeners) cb();
  }

  setServerClock(fn: () => number): void {
    this.getServerNowMs = fn;
  }

  /**
   * Kullanıcı tıklaması içinde çağrılırsa tarayıcı ses kilidini açar.
   */
  unlockAudioElement(): void {
    try {
      void this.player?.activateElement?.();
    } catch {
      // yoksay
    }
  }

  async setVolume(vol: number): Promise<void> {
    this.volume = Math.max(0, Math.min(1, vol));
    try {
      window.localStorage.setItem(STORAGE_VOL, this.volume.toFixed(2));
    } catch {
      // yoksay
    }
    if (this.player) {
      try {
        await this.player.setVolume(this.volume);
      } catch {
        // yoksay
      }
    }
  }

  async ensureConnected(): Promise<void> {
    if (!this.auth.isAuthenticated) {
      this.statusText = 'Bağlı değil';
      this.emitStatus();
      return;
    }
    if (this.isReady || this.connecting) return;

    this.connecting = true;
    this.errorText = null;
    this.statusText = 'CarPlay Spotify cihazı başlatılıyor...';
    this.emitStatus();

    try {
      await this.loadSdkScript();
      if (!window.Spotify?.Player) {
        throw new Error('Spotify Web Playback SDK yüklenemedi.');
      }

      const player = new window.Spotify.Player({
        name: 'Midnight Cruise CarPlay',
        getOAuthToken: (cb) => {
          void this.auth.getValidAccessToken().then((token) => {
            if (token) cb(token);
          });
        },
        volume: this.volume,
      });

      player.addListener('ready', (payload) => {
        const { device_id } = (payload || {}) as { device_id?: string };
        this.deviceId = device_id || null;
        this.connecting = false;
        this.errorText = null;
        this.statusText = 'CarPlay Hazır';
        this.emitStatus();
        this.startDriftLoop();
        if (this.lastRoomMusic) {
          void this.syncWithRoomMusic(this.lastRoomMusic, true);
        }
      });

      player.addListener('not_ready', () => {
        this.deviceId = null;
        this.statusText = 'Cihaz çevrimdışı oldu';
        this.emitStatus();
      });

      player.addListener('initialization_error', (payload) => {
        const { message } = (payload || {}) as { message?: string };
        this.connecting = false;
        this.errorText = `SDK başlatma hatası: ${message || 'Tarayıcı DRM (EME) desteği kapalı olabilir.'}`;
        this.statusText = 'Hata';
        this.emitStatus();
      });

      player.addListener('authentication_error', (payload) => {
        const { message } = (payload || {}) as { message?: string };
        this.connecting = false;
        this.errorText = `Spotify kimlik hatası: ${message || 'Tekrar giriş yap.'}`;
        this.statusText = 'Oturum Hatası';
        this.emitStatus();
      });

      player.addListener('account_error', () => {
        this.connecting = false;
        this.errorText = 'Spotify Web Playback için aktif Spotify Premium hesabı zorunludur.';
        this.statusText = 'Premium Gerekli';
        this.emitStatus();
      });

      player.addListener('playback_error', (payload) => {
        const { message } = (payload || {}) as { message?: string };
        this.errorText = `Oynatma hatası: ${message || 'Şarkı bu bölgede çalınamıyor.'}`;
        this.emitStatus();
      });

      this.player = player;
      const connected = await player.connect();
      if (!connected) {
        this.connecting = false;
        this.errorText = 'Spotify cihazına bağlanılamadı.';
        this.statusText = 'Bağlantı Hatası';
        this.emitStatus();
      }
    } catch (err) {
      this.connecting = false;
      this.errorText = err instanceof Error ? err.message : 'Spotify SDK başlatılamadı.';
      this.statusText = 'Hata';
      this.emitStatus();
    }
  }

  disconnect(): void {
    this.stopDriftLoop();
    if (this.player) {
      try {
        this.player.disconnect();
      } catch {
        // yoksay
      }
      this.player = null;
    }
    this.deviceId = null;
    this.connecting = false;
    this.lastSyncedUri = null;
    this.lastSyncedPlaying = false;
    this.lastSyncedUpdatedMs = 0;
    this.statusText = 'Bağlı değil';
    this.emitStatus();
  }

  async syncWithRoomMusic(music: RoomMusicState, force = false): Promise<void> {
    this.lastRoomMusic = music;
    if (!this.auth.isAuthenticated) return;
    if (!this.isReady || !this.deviceId || !this.player) {
      void this.ensureConnected();
      return;
    }

    const current = music.current;
    if (!current) {
      if (this.lastSyncedPlaying || force) {
        this.lastSyncedUri = null;
        this.lastSyncedPlaying = false;
        this.lastSyncedUpdatedMs = music.updatedAtServerMs;
        try {
          await this.player.pause();
        } catch {
          // yoksay
        }
      }
      return;
    }

    const targetMs = this.computeExpectedPositionMs(music);
    const uriChanged = current.uri !== this.lastSyncedUri;
    const playChanged = music.isPlaying !== this.lastSyncedPlaying;
    const seekedOrUpdated = music.updatedAtServerMs !== this.lastSyncedUpdatedMs;

    if (!force && !uriChanged && !playChanged && !seekedOrUpdated) {
      return;
    }

    this.lastSyncedUri = current.uri;
    this.lastSyncedPlaying = music.isPlaying;
    this.lastSyncedUpdatedMs = music.updatedAtServerMs;

    if (!music.isPlaying) {
      try {
        await this.player.pause();
      } catch {
        // yoksay
      }
      return;
    }

    // Aynı şarkı zaten yüklü ve sadece resume/seek ise daha hızlı yerel SDK çağrısı dene
    if (!force && !uriChanged) {
      try {
        const sdkState = await this.player.getCurrentState();
        if (sdkState?.track_window?.current_track?.uri === current.uri) {
          if (Math.abs(sdkState.position - targetMs) > 900) {
            await this.player.seek(targetMs);
          }
          if (sdkState.paused) {
            await this.player.resume();
          }
          return;
        }
      } catch {
        // Web API play komutuna düş
      }
    }

    await this.playTrackOnDevice(current.uri, targetMs);
  }

  private async playTrackOnDevice(uri: string, positionMs: number): Promise<void> {
    if (!this.deviceId) return;
    const token = await this.auth.getValidAccessToken();
    if (!token) return;

    try {
      const res = await fetch(
        `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(this.deviceId)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            uris: [uri],
            position_ms: Math.max(0, Math.round(positionMs)),
          }),
        },
      );

      if (res.status === 403) {
        this.errorText = 'Premium hesap veya 5 kişilik allowlist izni eksik (403).';
        this.emitStatus();
      } else if (res.ok || res.status === 204) {
        if (this.errorText) {
          this.errorText = null;
          this.emitStatus();
        }
      }
    } catch {
      // Geçici ağ hatasını bir sonraki senkronda telafi eder
    }
  }

  computeExpectedPositionMs(music: RoomMusicState): number {
    if (!music.current) return 0;
    const raw = music.isPlaying
      ? music.positionMs + Math.max(0, this.getServerNowMs() - music.updatedAtServerMs)
      : music.positionMs;
    return Math.max(0, Math.min(music.current.durationMs, raw));
  }

  private startDriftLoop(): void {
    this.stopDriftLoop();
    this.driftTimer = window.setInterval(() => {
      void this.checkDrift();
    }, 4000);
  }

  private stopDriftLoop(): void {
    if (this.driftTimer !== null) {
      window.clearInterval(this.driftTimer);
      this.driftTimer = null;
    }
  }

  private async checkDrift(): Promise<void> {
    const music = this.lastRoomMusic;
    if (!music?.current || !music.isPlaying || !this.player || !this.isReady) return;

    try {
      const sdkState = await this.player.getCurrentState();
      if (!sdkState) return;
      const playingUri = sdkState.track_window?.current_track?.uri;
      const targetMs = this.computeExpectedPositionMs(music);

      if (playingUri !== music.current.uri) {
        await this.playTrackOnDevice(music.current.uri, targetMs);
        return;
      }

      if (sdkState.paused && targetMs < music.current.durationMs - 1500) {
        await this.player.resume();
      }

      const diff = Math.abs(sdkState.position - targetMs);
      if (diff > 1300 && targetMs < music.current.durationMs - 1000) {
        await this.player.seek(targetMs);
      }
    } catch {
      // yoksay
    }
  }

  private loadSdkScript(): Promise<void> {
    if (window.Spotify?.Player) return Promise.resolve();
    if (this.sdkLoadPromise) return this.sdkLoadPromise;

    this.sdkLoadPromise = new Promise<void>((resolve, reject) => {
      const prevReady = window.onSpotifyWebPlaybackSDKReady;
      window.onSpotifyWebPlaybackSDKReady = () => {
        prevReady?.();
        resolve();
      };

      const existing = document.querySelector<HTMLScriptElement>(
        'script[src="https://sdk.scdn.co/spotify-player.js"]',
      );
      if (existing) {
        // Script zaten sayfada ama henüz tetiklenmemiş olabilir
        window.setTimeout(() => {
          if (window.Spotify?.Player) resolve();
        }, 1200);
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      script.async = true;
      script.onerror = () => reject(new Error('Spotify SDK betiği indirilemedi.'));
      document.head.appendChild(script);
    });

    return this.sdkLoadPromise;
  }
}

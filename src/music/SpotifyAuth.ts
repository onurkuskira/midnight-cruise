import type { SpotifyTrackMeta } from '../shared/types.ts';

const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'user-library-read',
].join(' ');

const STORAGE_TOKEN = 'chilldrive_spotify_tokens_v1';
const STORAGE_VERIFIER = 'chilldrive_spotify_pkce_verifier';
const STORAGE_RETURN_URL = 'chilldrive_spotify_return_url';
const STORAGE_CUSTOM_CLIENT_ID = 'chilldrive_spotify_client_id';

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
}

export interface SpotifyUserProfile {
  id: string;
  displayName: string;
  product: string;
  email?: string;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  trackCount: number;
  imageUrl: string;
}

interface RawSpotifyImage {
  url?: string;
}

interface RawSpotifyArtist {
  name?: string;
}

interface RawSpotifyTrack {
  uri?: string;
  name?: string;
  duration_ms?: number;
  is_playable?: boolean;
  artists?: RawSpotifyArtist[];
  album?: {
    images?: RawSpotifyImage[];
  };
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateCodeVerifier(length = 64): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes).slice(0, 96);
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

function toTrackMeta(raw: RawSpotifyTrack, addedBy = ''): SpotifyTrackMeta | null {
  if (!raw?.uri || !raw.uri.startsWith('spotify:track:') || !raw.name) return null;
  const artist = (raw.artists || [])
    .map((a) => a.name)
    .filter(Boolean)
    .join(', ');
  const imgs = raw.album?.images || [];
  const albumArtUrl = imgs[1]?.url || imgs[0]?.url || imgs[imgs.length - 1]?.url || '';
  return {
    uri: raw.uri,
    title: raw.name.slice(0, 80),
    artist: (artist || 'Bilinmeyen Sanatçı').slice(0, 80),
    albumArtUrl,
    durationMs: Math.max(1000, Number(raw.duration_ms) || 180000),
    addedBy: addedBy.slice(0, 20),
  };
}

/**
 * Spotify OAuth 2.0 PKCE + Web API istemcisi:
 * - Client Secret gerektirmez; Client ID sunucunun /api/config uç noktasından (SPOTIFY_CLIENT_ID env) alınır.
 * - Sürüş ortasında bağlantı kopmaması için önce popup penceresiyle giriş yapar; engellenirse yönlendirmeye düşer.
 * - 1 saatlik token süresini refresh_token ile 5 dakika önceden sessizce yeniler.
 */
export class SpotifyAuth {
  private clientId = '';
  private tokens: StoredTokens | null = null;
  private profile: SpotifyUserProfile | null = null;
  private refreshPromise: Promise<string | null> | null = null;
  private readonly authListeners = new Set<() => void>();

  constructor() {
    this.loadStoredTokens();
    window.addEventListener('message', this.onWindowMessage);
  }

  get hasClientId(): boolean {
    return this.clientId.length > 0;
  }

  get isAuthenticated(): boolean {
    return Boolean(this.tokens?.accessToken);
  }

  get currentProfile(): SpotifyUserProfile | null {
    return this.profile;
  }

  get redirectUri(): string {
    return `${window.location.origin}/spotify/callback`;
  }

  onAuthChange(cb: () => void): () => void {
    this.authListeners.add(cb);
    return () => this.authListeners.delete(cb);
  }

  private emitAuthChange(): void {
    for (const cb of this.authListeners) cb();
  }

  async init(): Promise<'popup_done' | 'redirect_done' | 'none'> {
    await this.loadClientId();
    const cbResult = await this.handleCallbackIfPresent();
    if (cbResult === 'popup_done') {
      return 'popup_done';
    }
    if (this.isAuthenticated) {
      void this.fetchProfile().catch(() => {
        // Profil alınamazsa sessizce devam et
      });
    }
    return cbResult;
  }

  private async loadClientId(): Promise<void> {
    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { spotifyClientId?: string };
        if (json.spotifyClientId && json.spotifyClientId.trim()) {
          this.clientId = json.spotifyClientId.trim();
          return;
        }
      }
    } catch {
      // Sunucu yapılandırması okunamazsa yerel yedek kontrol edilir
    }
    try {
      const custom = window.localStorage.getItem(STORAGE_CUSTOM_CLIENT_ID);
      if (custom && custom.trim()) {
        this.clientId = custom.trim();
      }
    } catch {
      // yoksay
    }
  }

  setCustomClientId(id: string): void {
    const clean = id.trim();
    this.clientId = clean;
    try {
      if (clean) window.localStorage.setItem(STORAGE_CUSTOM_CLIENT_ID, clean);
      else window.localStorage.removeItem(STORAGE_CUSTOM_CLIENT_ID);
    } catch {
      // yoksay
    }
    this.emitAuthChange();
  }

  private async handleCallbackIfPresent(): Promise<'popup_done' | 'redirect_done' | 'none'> {
    if (window.location.pathname !== '/spotify/callback') return 'none';

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const error = params.get('error');
    const isPopup = Boolean(window.opener && window.opener !== window);

    if (error || !code) {
      if (isPopup) {
        try {
          window.opener.postMessage(
            { type: 'spotify_auth_error', error: error || 'Giriş iptal edildi.' },
            window.location.origin,
          );
        } catch {
          // yoksay
        }
        window.close();
        return 'popup_done';
      }
      this.restoreReturnUrl();
      return 'redirect_done';
    }

    const verifier = this.readVerifier();
    if (!verifier || !this.clientId) {
      if (isPopup) {
        window.close();
        return 'popup_done';
      }
      this.restoreReturnUrl();
      return 'redirect_done';
    }

    try {
      const body = new URLSearchParams({
        client_id: this.clientId,
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
        code_verifier: verifier,
      });

      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Token hatası (${res.status}): ${text.slice(0, 120)}`);
      }

      const data = (await res.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in: number;
      };

      this.saveTokens({
        accessToken: data.access_token,
        refreshToken: data.refresh_token || '',
        expiresAtMs: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
      });
      this.clearVerifier();

      if (isPopup) {
        try {
          window.opener.postMessage({ type: 'spotify_auth_complete' }, window.location.origin);
        } catch {
          // yoksay
        }
        window.close();
        return 'popup_done';
      }
    } catch (err) {
      console.error('[SpotifyAuth] Callback exchange hatası:', err);
      if (isPopup) {
        try {
          window.opener.postMessage(
            {
              type: 'spotify_auth_error',
              error: err instanceof Error ? err.message : 'Spotify bağlantısı tamamlanamadı.',
            },
            window.location.origin,
          );
        } catch {
          // yoksay
        }
        window.close();
        return 'popup_done';
      }
    }

    this.restoreReturnUrl();
    this.emitAuthChange();
    return 'redirect_done';
  }

  async startLogin(): Promise<void> {
    if (!this.clientId) {
      throw new Error('SPOTIFY_CLIENT_ID sunucuda tanımlı değil.');
    }

    // Spotify 2026 kuralı: http://localhost yasaktır, 127.0.0.1 gerekir
    if (window.location.hostname === 'localhost') {
      throw new Error(
        `Spotify localhost'u kabul etmiyor. Adresi http://127.0.0.1:${window.location.port || '5173'} olarak aç.`,
      );
    }

    const verifier = generateCodeVerifier();
    const challenge = await generateCodeChallenge(verifier);
    this.saveVerifier(verifier);

    try {
      window.sessionStorage.setItem(STORAGE_RETURN_URL, window.location.href);
    } catch {
      // yoksay
    }

    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPES,
    });

    const authUrl = `https://accounts.spotify.com/authorize?${params.toString()}`;

    // Önce popup ile aç (çok oyunculu odadan kopmamak için!)
    const w = 480;
    const h = 680;
    const left = Math.round(window.screenX + (window.outerWidth - w) / 2);
    const top = Math.round(window.screenY + (window.outerHeight - h) / 2);
    const popup = window.open(
      authUrl,
      'midnight_cruise_spotify_auth',
      `width=${w},height=${h},left=${left},top=${top},noopener=no`,
    );

    if (!popup || popup.closed) {
      window.location.assign(authUrl);
    }
  }

  logout(): void {
    this.tokens = null;
    this.profile = null;
    try {
      window.localStorage.removeItem(STORAGE_TOKEN);
    } catch {
      // yoksay
    }
    this.emitAuthChange();
  }

  async getValidAccessToken(): Promise<string | null> {
    this.loadStoredTokens();
    if (!this.tokens) return null;

    if (Date.now() < this.tokens.expiresAtMs - 180_000) {
      return this.tokens.accessToken;
    }

    if (!this.tokens.refreshToken || !this.clientId) {
      this.logout();
      return null;
    }

    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = this.performTokenRefresh().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async performTokenRefresh(): Promise<string | null> {
    if (!this.tokens?.refreshToken || !this.clientId) return null;
    try {
      const body = new URLSearchParams({
        client_id: this.clientId,
        grant_type: 'refresh_token',
        refresh_token: this.tokens.refreshToken,
      });

      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          this.logout();
        }
        return null;
      }

      const data = (await res.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in: number;
      };

      const next: StoredTokens = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || this.tokens.refreshToken,
        expiresAtMs: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
      };
      this.saveTokens(next);
      return next.accessToken;
    } catch {
      return this.tokens?.accessToken ?? null;
    }
  }

  private async apiFetch<T>(endpoint: string, init?: RequestInit): Promise<T> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Önce Spotify hesabını bağlamalısın.');
    }
    const url = endpoint.startsWith('http') ? endpoint : `https://api.spotify.com/v1${endpoint}`;
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init?.headers || {}),
      },
    });

    if (res.status === 401) {
      this.logout();
      throw new Error('Spotify oturumunun süresi doldu, tekrar bağlan.');
    }
    if (res.status === 403) {
      throw new Error(
        'Spotify erişimi reddedildi (403). Hesabın Premium olmalı ve 5 kişilik allowlist içinde ekli olmalı.',
      );
    }
    if (res.status === 429) {
      throw new Error('Spotify istek limiti aşıldı, birkaç saniye bekleyip tekrar dene.');
    }
    if (!res.ok) {
      throw new Error(`Spotify API hatası (${res.status})`);
    }
    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  async fetchProfile(): Promise<SpotifyUserProfile | null> {
    const data = await this.apiFetch<{
      id: string;
      display_name?: string;
      product?: string;
      email?: string;
    }>('/me');
    this.profile = {
      id: data.id,
      displayName: data.display_name || data.id,
      product: data.product || 'unknown',
      email: data.email,
    };
    this.emitAuthChange();
    return this.profile;
  }

  async searchTracks(query: string, addedBy: string): Promise<SpotifyTrackMeta[]> {
    const q = query.trim();
    if (!q) return [];

    // Kullanıcı doğrudan Spotify parça linki veya URI yapıştırdıysa doğrudan çek
    const directTrackId = this.extractTrackId(q);
    if (directTrackId) {
      const raw = await this.apiFetch<RawSpotifyTrack>(`/tracks/${encodeURIComponent(directTrackId)}`);
      const meta = toTrackMeta(raw, addedBy);
      return meta ? [meta] : [];
    }

    const params = new URLSearchParams({
      q,
      type: 'track',
      limit: '10', // 2026 Development Mode max limit = 10
    });
    const data = await this.apiFetch<{ tracks?: { items?: RawSpotifyTrack[] } }>(
      `/search?${params.toString()}`,
    );
    const items = data.tracks?.items || [];
    return items.map((t) => toTrackMeta(t, addedBy)).filter((x): x is SpotifyTrackMeta => Boolean(x));
  }

  async getLikedTracks(addedBy: string): Promise<SpotifyTrackMeta[]> {
    const data = await this.apiFetch<{ items?: Array<{ track?: RawSpotifyTrack }> }>(
      '/me/tracks?limit=25',
    );
    return (data.items || [])
      .map((item) => (item.track ? toTrackMeta(item.track, addedBy) : null))
      .filter((x): x is SpotifyTrackMeta => Boolean(x));
  }

  async getUserPlaylists(): Promise<SpotifyPlaylistSummary[]> {
    const data = await this.apiFetch<{
      items?: Array<{
        id: string;
        name: string;
        tracks?: { total?: number };
        images?: RawSpotifyImage[];
      }>;
    }>('/me/playlists?limit=20');

    return (data.items || [])
      .filter((p) => Boolean(p?.id && p?.name))
      .map((p) => ({
        id: p.id,
        name: p.name.slice(0, 60),
        trackCount: p.tracks?.total ?? 0,
        imageUrl: p.images?.[0]?.url || '',
      }));
  }

  async getPlaylistTracks(playlistId: string, addedBy: string): Promise<SpotifyTrackMeta[]> {
    const data = await this.apiFetch<{ items?: Array<{ track?: RawSpotifyTrack }> }>(
      `/playlists/${encodeURIComponent(playlistId)}/tracks?limit=30`,
    );
    return (data.items || [])
      .map((item) => (item.track ? toTrackMeta(item.track, addedBy) : null))
      .filter((x): x is SpotifyTrackMeta => Boolean(x));
  }

  private extractTrackId(input: string): string | null {
    const uriMatch = input.match(/^spotify:track:([A-Za-z0-9]{16,32})$/);
    if (uriMatch) return uriMatch[1];
    const urlMatch = input.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]{16,32})/);
    if (urlMatch) return urlMatch[1];
    return null;
  }

  private onWindowMessage = (event: MessageEvent): void => {
    if (event.origin !== window.location.origin) return;
    const data = event.data as { type?: string; error?: string } | null;
    if (!data?.type) return;
    if (data.type === 'spotify_auth_complete') {
      this.loadStoredTokens();
      void this.fetchProfile().catch(() => {
        this.emitAuthChange();
      });
      this.emitAuthChange();
    }
  };

  private loadStoredTokens(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_TOKEN);
      if (!raw) {
        this.tokens = null;
        return;
      }
      const parsed = JSON.parse(raw) as Partial<StoredTokens>;
      if (parsed.accessToken && typeof parsed.expiresAtMs === 'number') {
        this.tokens = {
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken || '',
          expiresAtMs: parsed.expiresAtMs,
        };
      }
    } catch {
      this.tokens = null;
    }
  }

  private saveTokens(tokens: StoredTokens): void {
    this.tokens = tokens;
    try {
      window.localStorage.setItem(STORAGE_TOKEN, JSON.stringify(tokens));
    } catch {
      // yoksay
    }
  }

  private saveVerifier(verifier: string): void {
    try {
      window.localStorage.setItem(STORAGE_VERIFIER, verifier);
    } catch {
      // yoksay
    }
  }

  private readVerifier(): string | null {
    try {
      return window.localStorage.getItem(STORAGE_VERIFIER);
    } catch {
      return null;
    }
  }

  private clearVerifier(): void {
    try {
      window.localStorage.removeItem(STORAGE_VERIFIER);
    } catch {
      // yoksay
    }
  }

  private restoreReturnUrl(): void {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_RETURN_URL);
      window.sessionStorage.removeItem(STORAGE_RETURN_URL);
      if (saved && saved.startsWith(window.location.origin)) {
        const u = new URL(saved);
        window.history.replaceState(null, '', u.pathname + u.search + u.hash);
        return;
      }
    } catch {
      // yoksay
    }
    window.history.replaceState(null, '', '/');
  }
}

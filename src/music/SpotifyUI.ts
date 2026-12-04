import type { NetworkManager } from '../network/NetworkManager.ts';
import type { RoomMusicState, SpotifyTrackMeta } from '../shared/types.ts';
import type { SpotifyAuth, SpotifyPlaylistSummary } from './SpotifyAuth.ts';
import type { SpotifyPlayer } from './SpotifyPlayer.ts';

type MusicTab = 'search' | 'liked' | 'playlists' | 'queue';

export interface SpotifyUICallbacks {
  onOpenChange: (open: boolean) => void;
  onNotice?: (message: string) => void;
}

/**
 * Araç İçi Spotify CarPlay Kontrol Çekmecesi (J tuşu veya HUD "SPOTIFY" butonu):
 * - Her 5 oyuncu kendi Premium Spotify hesabıyla odadan kopmadan bağlanır.
 * - Şarkı arama, Spotify link yapıştırma, Beğenilenler ve Çalma Listeleri tek paneldedir.
 * - Herhangi bir oyuncu "Çal" veya "+ Sıra" dediğinde tüm araçtaki 3B CarPlay ekranı ve ses senkronize olur.
 */
export class SpotifyUI {
  private readonly root: HTMLElement;
  private readonly auth: SpotifyAuth;
  private readonly player: SpotifyPlayer;
  private readonly network: NetworkManager;
  private readonly callbacks: SpotifyUICallbacks;

  private open = false;
  private activeTab: MusicTab = 'search';
  private searchQuery = '';
  private searchResults: SpotifyTrackMeta[] = [];
  private likedTracks: SpotifyTrackMeta[] = [];
  private playlists: SpotifyPlaylistSummary[] = [];
  private selectedPlaylist: SpotifyPlaylistSummary | null = null;
  private playlistTracks: SpotifyTrackMeta[] = [];
  private loading = false;
  private errorBanner: string | null = null;
  private likedLoaded = false;
  private playlistsLoaded = false;

  constructor(
    root: HTMLElement,
    auth: SpotifyAuth,
    player: SpotifyPlayer,
    network: NetworkManager,
    callbacks: SpotifyUICallbacks,
  ) {
    this.root = root;
    this.auth = auth;
    this.player = player;
    this.network = network;
    this.callbacks = callbacks;
    this.root.classList.add('hidden');

    this.auth.onAuthChange(() => {
      if (this.auth.isAuthenticated) {
        this.errorBanner = null;
        void this.player.ensureConnected();
      } else {
        this.player.disconnect();
        this.likedLoaded = false;
        this.playlistsLoaded = false;
      }
      if (this.open) this.render();
    });

    this.player.onStatusChange(() => {
      if (this.open) this.render();
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  setOpen(next: boolean): void {
    if (this.open === next) return;
    if (next) {
      const lockerName = this.network.getCarplayLockedByOtherName();
      if (lockerName) {
        this.callbacks.onNotice?.(
          `${lockerName} şu an CarPlay ekranını kullanıyor. Kapatınca açabilirsin.`,
        );
        return;
      }
      this.network.setCarplayLock(true);
    } else {
      this.network.setCarplayLock(false);
    }

    this.open = next;
    this.root.classList.toggle('hidden', !next);
    this.callbacks.onOpenChange(next);
    if (next) {
      if (this.auth.isAuthenticated && !this.player.isReady) {
        void this.player.ensureConnected();
      }
      this.render();
    }
  }

  refresh(): void {
    if (this.open) {
      const lockerName = this.network.getCarplayLockedByOtherName();
      if (lockerName) {
        this.open = false;
        this.root.classList.add('hidden');
        this.callbacks.onOpenChange(false);
        this.callbacks.onNotice?.(`${lockerName} CarPlay ekranını devraldı.`);
        return;
      }
      this.render();
    }
  }

  private getLocalPlayerName(): string {
    const pid = this.network.localPlayerId;
    if (pid && this.network.state?.players[pid]) {
      return this.network.state.players[pid].name;
    }
    return this.auth.currentProfile?.displayName || 'Yolcu';
  }

  private getRoomMusic(): RoomMusicState | null {
    return this.network.state?.music ?? null;
  }

  private render(): void {
    const isAuth = this.auth.isAuthenticated;
    const hasClientId = this.auth.hasClientId;
    const music = this.getRoomMusic();
    const profile = this.auth.currentProfile;
    const activeErr = this.errorBanner || this.player.errorText;
    const volPct = Math.round(this.player.volume * 100);

    this.root.innerHTML = `
      <div class="modal-backdrop spotify-backdrop" id="sp-backdrop">
        <div class="modal-card spotify-modal" role="dialog" aria-label="Spotify CarPlay">
          <div class="spotify-header">
            <div class="spotify-title-group">
              <span class="spotify-dot ${this.player.isReady ? 'ready' : ''}"></span>
              <div>
                <span class="lobby-badge spotify-badge">SPOTIFY CARPLAY · CANLI SENKRON</span>
                <h2>Araç Müzik Merkezi</h2>
              </div>
            </div>
            <div class="spotify-header-right">
              <span class="spotify-status-pill">${this.escapeHtml(this.player.statusText)}</span>
              <button type="button" class="toast-close spotify-close" id="sp-close-btn" aria-label="Kapat">×</button>
            </div>
          </div>

          ${
            activeErr
              ? `<div class="spotify-error-banner">${this.escapeHtml(activeErr)}</div>`
              : ''
          }

          ${
            music?.current
              ? `
            <div class="spotify-now-bar">
              ${
                music.current.albumArtUrl
                  ? `<img class="sp-now-cover" src="${this.escapeHtml(music.current.albumArtUrl)}" alt="" />`
                  : `<div class="sp-now-cover placeholder">♪</div>`
              }
              <div class="sp-now-meta">
                <strong>${this.escapeHtml(music.current.title)}</strong>
                <span>${this.escapeHtml(music.current.artist)} · Ekleyen: ${this.escapeHtml(music.current.addedBy)}</span>
              </div>
              <div class="sp-now-controls">
                <button type="button" class="mini-btn accent" id="sp-toggle-play-btn">
                  ${music.isPlaying ? '⏸ DURAKLAT' : '▶ DEVAM'}
                </button>
                <button type="button" class="mini-btn" id="sp-next-btn" title="Sonraki parça (P)">⏭ SONRAKİ</button>
              </div>
            </div>
          `
              : ''
          }

          <div class="spotify-vol-row">
            <span>Müzik Sesi</span>
            <input type="range" id="sp-vol-slider" min="0" max="100" step="1" value="${volPct}" />
            <strong id="sp-vol-val">${volPct}%</strong>
          </div>

          ${
            !isAuth
              ? this.renderConnectView(hasClientId)
              : `
            <div class="spotify-tabs">
              <button type="button" class="sp-tab ${this.activeTab === 'search' ? 'active' : ''}" data-sp-tab="search">Ara / Link</button>
              <button type="button" class="sp-tab ${this.activeTab === 'liked' ? 'active' : ''}" data-sp-tab="liked">Beğenilenler</button>
              <button type="button" class="sp-tab ${this.activeTab === 'playlists' ? 'active' : ''}" data-sp-tab="playlists">Listelerim</button>
              <button type="button" class="sp-tab ${this.activeTab === 'queue' ? 'active' : ''}" data-sp-tab="queue">Araç Sırası (${music?.queue.length ?? 0})</button>
            </div>

            <div class="spotify-body">
              ${this.renderActiveTab(music)}
            </div>

            <div class="spotify-footer">
              <span class="muted">
                Bağlı hesap: <strong>${this.escapeHtml(profile?.displayName || 'Spotify Premium')}</strong>
              </span>
              <button type="button" class="mini-btn" id="sp-logout-btn">Bağlantıyı Kes</button>
            </div>
          `
          }
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderConnectView(hasClientId: boolean): string {
    return `
      <div class="spotify-connect-box">
        <p class="muted">
          Araçtaki herkes Spotify Premium hesabını bağladığında seçilen şarkılar <strong>tüm koltuklarda aynı saniyede</strong> çalar ve gerçek albüm kapağı 3B CarPlay ekranında görünür.
        </p>
        ${
          hasClientId
            ? `
          <button type="button" class="launch-btn spotify-login-btn" id="sp-login-btn">
            SPOTIFY İLE BAĞLAN (PREMİUM)
          </button>
          <p class="spotify-hint">
            Giriş ayrı pencerede açılır; sürüşten veya çok oyunculu odadan kopmazsın.
          </p>
        `
            : `
          <div class="spotify-setup-box">
            <p class="muted">
              Sunucuda <code>SPOTIFY_CLIENT_ID</code> tanımlı değil. Render <strong>Environment Variables</strong> içine ekleyebilir veya test için aşağıya yapıştırabilirsin:
            </p>
            <div class="spotify-search-form">
              <input type="text" id="sp-client-id-input" placeholder="Spotify Client ID yapıştır..." autocomplete="off" />
              <button type="button" class="mini-btn accent" id="sp-save-client-id">KAYDET</button>
            </div>
          </div>
        `
        }
      </div>
    `;
  }

  private renderActiveTab(music: RoomMusicState | null): string {
    if (this.activeTab === 'search') {
      return `
        <form class="spotify-search-form" id="sp-search-form">
          <input
            type="text"
            id="sp-search-input"
            placeholder="Şarkı/sanatçı ara veya Spotify linki yapıştır (Enter)..."
            value="${this.escapeHtml(this.searchQuery)}"
            autocomplete="off"
          />
          <button type="submit" class="mini-btn accent" id="sp-search-submit">ARA</button>
        </form>
        ${
          this.loading
            ? `<div class="sp-empty">Aranıyor...</div>`
            : this.searchResults.length === 0
              ? `<div class="sp-empty">İstediğin şarkının adını yazıp Enter'a bas veya bir Spotify şarkı linki yapıştır.</div>`
              : this.renderTrackList(this.searchResults, 'search')
        }
      `;
    }

    if (this.activeTab === 'liked') {
      if (this.loading) return `<div class="sp-empty">Beğenilen şarkıların yükleniyor...</div>`;
      if (this.likedTracks.length === 0) {
        return `<div class="sp-empty">Beğenilen şarkı bulunamadı.</div>`;
      }
      return this.renderTrackList(this.likedTracks, 'liked');
    }

    if (this.activeTab === 'playlists') {
      if (this.loading) return `<div class="sp-empty">Çalma listelerin yükleniyor...</div>`;
      if (this.selectedPlaylist) {
        return `
          <div class="sp-sub-header">
            <button type="button" class="mini-btn" id="sp-back-playlists">← Listelere Dön</button>
            <strong>${this.escapeHtml(this.selectedPlaylist.name)}</strong>
          </div>
          ${
            this.playlistTracks.length === 0
              ? `<div class="sp-empty">Bu listede çalınabilir şarkı bulunamadı.</div>`
              : this.renderTrackList(this.playlistTracks, 'playlist')
          }
        `;
      }
      if (this.playlists.length === 0) {
        return `<div class="sp-empty">Çalma listesi bulunamadı.</div>`;
      }
      return `
        <div class="sp-playlist-grid">
          ${this.playlists
            .map(
              (pl) => `
            <button type="button" class="sp-playlist-card" data-playlist-id="${this.escapeHtml(pl.id)}">
              ${
                pl.imageUrl
                  ? `<img src="${this.escapeHtml(pl.imageUrl)}" alt="" />`
                  : `<div class="sp-pl-placeholder">♫</div>`
              }
              <div class="sp-pl-info">
                <strong>${this.escapeHtml(pl.name)}</strong>
                <span>${pl.trackCount} parça</span>
              </div>
            </button>
          `,
            )
            .join('')}
        </div>
      `;
    }

    // Queue tab
    const queue = music?.queue || [];
    if (!music?.current && queue.length === 0) {
      return `<div class="sp-empty">Araçta henüz çalan şarkı yok. "Ara" veya "Listelerim" sekmesinden bir parça seç!</div>`;
    }
    return `
      <div class="sp-track-list">
        ${
          queue.length === 0
            ? `<div class="sp-empty">Sırada bekleyen parça yok. "+ Sıra" ile ortak kuyruğa şarkı ekleyebilirsin.</div>`
            : queue
                .map(
                  (t, i) => `
              <div class="sp-track-row">
                <span class="sp-q-num">${i + 1}</span>
                ${
                  t.albumArtUrl
                    ? `<img class="sp-track-thumb" src="${this.escapeHtml(t.albumArtUrl)}" alt="" />`
                    : `<div class="sp-track-thumb placeholder">♪</div>`
                }
                <div class="sp-track-info">
                  <strong>${this.escapeHtml(t.title)}</strong>
                  <span>${this.escapeHtml(t.artist)} · ${this.escapeHtml(t.addedBy)}</span>
                </div>
                <span class="sp-track-dur">${this.formatMs(t.durationMs)}</span>
              </div>
            `,
                )
                .join('')
        }
      </div>
    `;
  }

  private renderTrackList(tracks: SpotifyTrackMeta[], source: 'search' | 'liked' | 'playlist'): string {
    return `
      <div class="sp-track-list">
        ${tracks
          .map(
            (t, idx) => `
          <div class="sp-track-row">
            ${
              t.albumArtUrl
                ? `<img class="sp-track-thumb" src="${this.escapeHtml(t.albumArtUrl)}" alt="" />`
                : `<div class="sp-track-thumb placeholder">♪</div>`
            }
            <div class="sp-track-info">
              <strong>${this.escapeHtml(t.title)}</strong>
              <span>${this.escapeHtml(t.artist)} · ${this.formatMs(t.durationMs)}</span>
            </div>
            <div class="sp-track-actions">
              <button type="button" class="mini-btn accent" data-play-src="${source}" data-play-idx="${idx}">▶ ÇAL</button>
              <button type="button" class="mini-btn" data-queue-src="${source}" data-queue-idx="${idx}">+ SIRA</button>
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
    `;
  }

  private bindEvents(): void {
    this.root.querySelector('#sp-close-btn')?.addEventListener('click', () => this.setOpen(false));
    this.root.querySelector('#sp-backdrop')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.setOpen(false);
    });

    this.root.querySelector('#sp-login-btn')?.addEventListener('click', async () => {
      this.errorBanner = null;
      this.player.unlockAudioElement();
      try {
        await this.auth.startLogin();
      } catch (err) {
        this.errorBanner = err instanceof Error ? err.message : 'Giriş başlatılamadı.';
        this.render();
      }
    });

    this.root.querySelector('#sp-save-client-id')?.addEventListener('click', () => {
      const inp = this.root.querySelector<HTMLInputElement>('#sp-client-id-input');
      const val = inp?.value.trim() || '';
      if (val) {
        this.auth.setCustomClientId(val);
        this.errorBanner = null;
        this.render();
      }
    });

    this.root.querySelector('#sp-logout-btn')?.addEventListener('click', () => {
      this.auth.logout();
      this.render();
    });

    this.root.querySelector('#sp-toggle-play-btn')?.addEventListener('click', () => {
      this.player.unlockAudioElement();
      this.network.toggleMusicPause();
    });

    this.root.querySelector('#sp-next-btn')?.addEventListener('click', () => {
      this.player.unlockAudioElement();
      this.network.nextMusicTrack();
    });

    const volSlider = this.root.querySelector<HTMLInputElement>('#sp-vol-slider');
    volSlider?.addEventListener('input', () => {
      const pct = Number(volSlider.value);
      const valEl = this.root.querySelector('#sp-vol-val');
      if (valEl) valEl.textContent = `${pct}%`;
      void this.player.setVolume(pct / 100);
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-sp-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.spTab as MusicTab;
        this.activeTab = nextTab;
        this.errorBanner = null;
        if (nextTab === 'liked' && !this.likedLoaded) {
          void this.loadLikedTracks();
        } else if (nextTab === 'playlists' && !this.playlistsLoaded) {
          void this.loadPlaylists();
        } else {
          this.render();
        }
      });
    });

    const searchForm = this.root.querySelector<HTMLFormElement>('#sp-search-form');
    searchForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = this.root.querySelector<HTMLInputElement>('#sp-search-input');
      this.searchQuery = inp?.value.trim() || '';
      if (this.searchQuery) {
        void this.runSearch(this.searchQuery);
      }
    });

    this.root.querySelector('#sp-back-playlists')?.addEventListener('click', () => {
      this.selectedPlaylist = null;
      this.playlistTracks = [];
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-playlist-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const plId = btn.dataset.playlistId;
        const pl = this.playlists.find((p) => p.id === plId);
        if (pl) void this.openPlaylist(pl);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-play-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const track = this.getTrackFromDataset(btn.dataset.playSrc, btn.dataset.playIdx);
        if (track) {
          this.player.unlockAudioElement();
          this.network.playMusicTrack({ ...track, addedBy: this.getLocalPlayerName() });
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-queue-src]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const track = this.getTrackFromDataset(btn.dataset.queueSrc, btn.dataset.queueIdx);
        if (track) {
          this.player.unlockAudioElement();
          this.network.queueMusicTrack({ ...track, addedBy: this.getLocalPlayerName() });
          btn.textContent = '✓ EKLENDİ';
          btn.disabled = true;
        }
      });
    });
  }

  private getTrackFromDataset(src?: string, idxStr?: string): SpotifyTrackMeta | null {
    const idx = Number(idxStr);
    if (!Number.isInteger(idx) || idx < 0) return null;
    if (src === 'search') return this.searchResults[idx] ?? null;
    if (src === 'liked') return this.likedTracks[idx] ?? null;
    if (src === 'playlist') return this.playlistTracks[idx] ?? null;
    return null;
  }

  private async runSearch(query: string): Promise<void> {
    this.loading = true;
    this.errorBanner = null;
    this.render();
    try {
      this.searchResults = await this.auth.searchTracks(query, this.getLocalPlayerName());
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : 'Arama başarısız.';
      this.searchResults = [];
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private async loadLikedTracks(): Promise<void> {
    this.loading = true;
    this.errorBanner = null;
    this.render();
    try {
      this.likedTracks = await this.auth.getLikedTracks(this.getLocalPlayerName());
      this.likedLoaded = true;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : 'Beğenilenler alınamadı.';
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private async loadPlaylists(): Promise<void> {
    this.loading = true;
    this.errorBanner = null;
    this.render();
    try {
      this.playlists = await this.auth.getUserPlaylists();
      this.playlistsLoaded = true;
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : 'Listeler alınamadı.';
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private async openPlaylist(pl: SpotifyPlaylistSummary): Promise<void> {
    this.selectedPlaylist = pl;
    this.loading = true;
    this.errorBanner = null;
    this.render();
    try {
      this.playlistTracks = await this.auth.getPlaylistTracks(pl.id, this.getLocalPlayerName());
    } catch (err) {
      this.errorBanner = err instanceof Error ? err.message : 'Liste şarkıları alınamadı.';
      this.playlistTracks = [];
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private formatMs(ms: number): string {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

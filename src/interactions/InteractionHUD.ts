import type { EventBus } from '../core/EventBus.ts';
import type { NetworkManager } from '../network/NetworkManager.ts';
import { SEAT_LABELS, SEAT_ORDER, getDriverSeat, isRearSeat } from '../shared/constants.ts';
import type { RestStopState, RoomState, SeatId, VehicleTelemetry } from '../shared/types.ts';

export interface InteractionHUDCallbacks {
  onSummonRestStop: () => void;
  onEnterRestStop: () => void;
  onLeaveRestStop: () => void;
  onToggleRain: () => boolean;
  onToggleMute: () => boolean;
  onVolumeChange: (volume: number) => void;
  onTogglePerformanceMode: () => boolean;
  onOpenSpotify: () => void;
  onResumeFromPause: () => void;
  onLeaveSession: () => void;
}

/**
 * Sade, şampanya-altın ve buzlu siyah temalı sürüş arayüzü,
 * klavye kısayol göstergesi ve Mola / Rol Değişimi paneli.
 */
export class InteractionHUD {
  private readonly root: HTMLElement;
  private readonly bus: EventBus;
  private readonly network: NetworkManager;
  private readonly callbacks: InteractionHUDCallbacks;

  private restStopStatus: RestStopState | null = null;
  private restStopPanelOpen = false;
  private copiedFeedback = false;
  private inviteToastDismissed = false;
  private inviteToastLink: string | null = null;
  private inviteToastCode: string | null = null;
  private raining = true;
  private muted = false;
  private volume = 0.75;
  private performanceMode = true;
  private pointerLocked = false;
  private helpDrawerOpen = false;
  private pauseMenuOpen = false;
  private lastPillsHtml = '';
  private pendingDriverTransfer: { requesterId: string; requesterName: string } | null = null;
  private seatNoticeText: string | null = null;
  private seatNoticeTimer: number | null = null;

  private speedEl: HTMLElement | null = null;
  private gearEl: HTMLElement | null = null;
  private rpmBarEl: HTMLElement | null = null;
  private zoneEl: HTMLElement | null = null;
  private distanceEl: HTMLElement | null = null;
  private timerEl: HTMLElement | null = null;
  private clockEl: HTMLElement | null = null;
  private restBannerEl: HTMLElement | null = null;
  private cockpitPillsEl: HTMLElement | null = null;

  constructor(
    root: HTMLElement,
    bus: EventBus,
    network: NetworkManager,
    callbacks: InteractionHUDCallbacks,
  ) {
    this.root = root;
    this.bus = bus;
    this.network = network;
    this.callbacks = callbacks;
    this.root.classList.add('hidden');
  }

  show(): void {
    this.root.classList.remove('hidden');
    this.renderShell();
  }

  showInviteToast(inviteLink: string, roomCode: string): void {
    this.inviteToastLink = inviteLink;
    this.inviteToastCode = roomCode;
    this.inviteToastDismissed = false;
    this.renderShell();
  }

  hide(): void {
    this.pauseMenuOpen = false;
    this.restStopPanelOpen = false;
    this.helpDrawerOpen = false;
    this.lastPillsHtml = '';
    this.root.classList.add('hidden');
  }

  get isPauseMenuOpen(): boolean {
    return this.pauseMenuOpen;
  }

  get isHelpDrawerOpen(): boolean {
    return this.helpDrawerOpen;
  }

  get isRestStopPanelOpen(): boolean {
    return this.restStopPanelOpen;
  }

  setPauseMenuOpen(open: boolean): void {
    if (this.pauseMenuOpen === open) return;
    this.pauseMenuOpen = open;
    this.renderShell();
  }

  /**
   * 8 saniyede bir gelen night_hour_update paketinde tüm HUD'ı yıkmadan
   * yalnızca mola modalı açıksa saat slider'ını ve başlığını yerinde günceller.
   */
  updateClockSliderOnly(nightHour: number): void {
    if (this.clockEl) {
      this.clockEl.textContent = this.formatNightHour(nightHour);
    }
    if (!this.restStopPanelOpen) return;
    const slider = this.root.querySelector<HTMLInputElement>('#night-hour-slider');
    if (slider && document.activeElement !== slider) {
      slider.value = nightHour.toFixed(2);
    }
    const heading = this.root.querySelector<HTMLElement>('#rest-clock-heading');
    if (heading) {
      heading.textContent = `GÜNÜN SAATİ (${this.formatNightHour(nightHour)})`;
    }
  }

  setPointerLocked(locked: boolean): void {
    this.pointerLocked = locked;
    const hint = this.root.querySelector('#look-hint');
    if (hint) hint.classList.toggle('hidden', locked);
  }

  setRainState(raining: boolean): void {
    this.raining = raining;
    this.renderShell();
  }

  setMutedState(muted: boolean): void {
    this.muted = muted;
    this.renderShell();
  }

  setPerformanceModeState(enabled: boolean): void {
    this.performanceMode = enabled;
    const btn = this.root.querySelector<HTMLButtonElement>('#toggle-perf-btn');
    if (btn) {
      btn.classList.toggle('on', enabled);
      btn.textContent = enabled ? 'PERF: AÇIK' : 'PERF';
    } else if (!this.root.classList.contains('hidden')) {
      this.renderShell();
    }
  }

  showDriverTransferRequest(requesterId: string, requesterName: string): void {
    this.pendingDriverTransfer = { requesterId, requesterName };
    this.renderShell();
  }

  showSeatNotice(message: string): void {
    this.seatNoticeText = message;
    if (this.seatNoticeTimer !== null) {
      window.clearTimeout(this.seatNoticeTimer);
    }
    this.seatNoticeTimer = window.setTimeout(() => {
      this.seatNoticeText = null;
      this.seatNoticeTimer = null;
      this.renderShell();
    }, 4500);
    this.renderShell();
  }

  setVolumeState(volume: number, muted: boolean): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.muted = muted;
    const slider = this.root.querySelector<HTMLInputElement>('#hud-volume-slider');
    if (slider) slider.value = String(Math.round(this.volume * 100));
    const pauseSlider = this.root.querySelector<HTMLInputElement>('#pause-volume-slider');
    if (pauseSlider) pauseSlider.value = String(Math.round(this.volume * 100));
    const pausePct = this.root.querySelector<HTMLElement>('#pause-volume-pct');
    if (pausePct) pausePct.textContent = `${this.muted ? 0 : Math.round(this.volume * 100)}%`;
    const muteBtn = this.root.querySelector<HTMLButtonElement>('#toggle-mute-btn');
    if (muteBtn) {
      muteBtn.classList.toggle('on', !this.muted);
      muteBtn.textContent = this.muted ? 'SESSİZ' : 'SES';
    }
  }

  toggleMinimalMode(): void {
    this.helpDrawerOpen = !this.helpDrawerOpen;
    const drawer = this.root.querySelector('#help-drawer');
    if (drawer) {
      drawer.classList.toggle('hidden', !this.helpDrawerOpen);
    }
    const hint = this.root.querySelector('#look-hint');
    if (hint) {
      hint.classList.toggle('hidden', this.pointerLocked || this.helpDrawerOpen);
    }
    const helpBtn = this.root.querySelector('#toggle-help-btn');
    if (helpBtn) {
      helpBtn.classList.toggle('on', this.helpDrawerOpen);
    }
  }

  setRestStopStatus(status: RestStopState): void {
    this.restStopStatus = status;
    this.updateRestStopBanner();
  }

  setRestStopPanelOpen(open: boolean): void {
    this.restStopPanelOpen = open;
    this.renderShell();
  }

  refreshRoomState(): void {
    this.renderShell();
  }

  updateTelemetry(telemetry: VehicleTelemetry, roomState: RoomState, zoneLabel = 'Gece Şehri'): void {
    if (this.speedEl) {
      this.speedEl.textContent = `${Math.round(telemetry.speedKmh)}`;
    }
    if (this.rpmBarEl) {
      this.rpmBarEl.style.width = `${Math.round(Math.max(8, Math.min(100, telemetry.rpmNorm * 100)))}%`;
    }
    if (this.gearEl) {
      if (telemetry.transmission === 'manual') {
        this.gearEl.textContent = telemetry.gear === 0 ? 'N' : `M${telemetry.gear}`;
      } else {
        this.gearEl.textContent =
          telemetry.stoppedAtRestStop || telemetry.gear === 0 ? 'P' : `D${telemetry.gear}`;
      }
    }
    if (this.zoneEl) {
      this.zoneEl.textContent = zoneLabel.toUpperCase();
    }
    if (this.distanceEl) {
      this.distanceEl.textContent = `${telemetry.distanceKm.toFixed(1)} km`;
    }
    if (this.clockEl) {
      this.clockEl.textContent = this.formatNightHour(roomState.nightHour);
    }
    if (this.timerEl) {
      const elapsedSec = Math.floor((Date.now() - roomState.startedAt) / 1000);
      if (roomState.config.durationMinutes === 0) {
        this.timerEl.textContent = `${this.formatDuration(elapsedSec)} · SINIRSIZ`;
      } else {
        const remaining = Math.max(0, roomState.config.durationMinutes * 60 - elapsedSec);
        this.timerEl.textContent = `KALAN ${this.formatDuration(remaining)}`;
      }
    }
    this.updateCockpitPills(roomState, telemetry);
  }

  private renderShell(): void {
    const state = this.network.state;
    if (!state) return;

    const localSeat = this.network.localSeat;
    const isDriver = this.network.isDriver;
    const players = Object.values(state.players);
    const inviteLink = this.network.getInviteLink();

    this.root.innerHTML = `
      <div class="hud-top-left hud-chrome">
        <div class="hud-strip">
          <span class="strip-badge">${isDriver ? 'SÜRÜCÜ' : 'YOLCU'}</span>
          <span class="strip-item">${localSeat ? SEAT_LABELS[localSeat] : ''}</span>
          <span class="strip-sep">·</span>
          <span class="strip-item zone-tag" id="hud-zone">PALMİYELİ BULVAR</span>
          <span class="strip-sep">·</span>
          <span class="strip-item" id="hud-clock">${this.formatNightHour(state.nightHour)}</span>
          <span class="strip-sep">·</span>
          <span class="strip-item muted-text" id="hud-timer">00:00</span>
        </div>
        ${
          players.length > 1
            ? `
          <div class="hud-strip compact-crew">
            ${players
              .map(
                (p) => `
              <span class="crew-pill">
                <span class="dot" style="background:${p.avatarColor}"></span>
                ${this.escapeHtml(p.name)}
              </span>
            `,
              )
              .join('')}
          </div>
        `
            : ''
        }
      </div>

      <div class="hud-top-right hud-chrome">
        <div class="hud-strip action-group">
          ${
            inviteLink
              ? `<button class="strip-btn ${this.copiedFeedback ? 'on' : ''}" id="copy-invite-btn" title="Oda davet linkini kopyala">${
                  this.copiedFeedback ? 'KOPYALANDI' : `ODA ${state.roomCode}`
                }</button><span class="strip-sep">|</span>`
              : ''
          }
          <button class="strip-btn ${this.raining ? 'on' : ''}" id="toggle-rain-btn" title="Yağmur (V)">
            ${this.raining ? 'YAĞMUR' : 'AÇIK'}
          </button>
          <span class="strip-sep">|</span>
          <button class="strip-btn ${!this.muted ? 'on' : ''}" id="toggle-mute-btn" title="Ortam sesi aç/kapat (N)">
            ${this.muted ? 'SESSİZ' : 'SES'}
          </button>
          <input
            type="range"
            id="hud-volume-slider"
            class="hud-volume-slider"
            min="0"
            max="100"
            step="1"
            value="${this.muted ? 0 : Math.round(this.volume * 100)}"
            title="Ses seviyesi"
            aria-label="Ses seviyesi"
          />
          <span class="strip-sep">|</span>
          <button
            class="strip-btn ${this.performanceMode ? 'on' : ''}"
            id="toggle-perf-btn"
            title="Performans Modu: Bloom ve Dikiz Aynasını kapatarak iGPU/laptop FPS'ini artırır"
          >
            ${this.performanceMode ? 'PERF: AÇIK' : 'PERF'}
          </button>
          <span class="strip-sep">|</span>
          <button class="strip-btn spotify-hud-btn" id="open-spotify-btn" title="Spotify CarPlay Müzik Merkezi (J)">
            ♪ SPOTIFY
          </button>
          <span class="strip-sep">|</span>
          <button class="strip-btn" id="summon-reststop-btn" title="Mola noktası (M)">
            MOLA
          </button>
          <span class="strip-sep">|</span>
          <button class="strip-btn ${this.helpDrawerOpen ? 'on' : ''}" id="toggle-help-btn" title="Tuş & Kokpit Yardımı (H)">
            [H]
          </button>
        </div>
      </div>

      <div class="look-hint ${this.pointerLocked || this.helpDrawerOpen || this.pauseMenuOpen ? 'hidden' : ''}" id="look-hint">
        <strong>Q</strong> Ortala · <strong>J</strong> Spotify · <strong>H</strong> Tuşlar · <strong>ESC</strong> Menü
      </div>

      ${
        this.pendingDriverTransfer
          ? `
        <div class="invite-toast hud-chrome" id="driver-transfer-toast">
          <span><strong>${this.escapeHtml(this.pendingDriverTransfer.requesterName)}</strong> direksiyona geçmek istiyor</span>
          <button type="button" class="mini-btn accent" id="approve-driver-transfer">ONAYLA</button>
          <button type="button" class="mini-btn" id="reject-driver-transfer">REDDET</button>
        </div>
      `
          : this.seatNoticeText
            ? `
        <div class="invite-toast hud-chrome" id="seat-notice-toast">
          <span>${this.escapeHtml(this.seatNoticeText)}</span>
        </div>
      `
            : this.inviteToastLink && this.inviteToastCode && !this.inviteToastDismissed
              ? `
        <div class="invite-toast hud-chrome" id="invite-toast">
          <span><strong>ODA ${this.escapeHtml(this.inviteToastCode)}</strong> · Arkadaşlarını bu linkle araca davet et</span>
          <button type="button" class="mini-btn accent" id="toast-copy-invite">
            ${this.copiedFeedback ? '✓ KOPYALANDI' : 'LİNKİ KOPYALA'}
          </button>
          <button type="button" class="toast-close" id="toast-close-btn" aria-label="Kapat">×</button>
        </div>
      `
              : ''
      }

      <div class="rest-banner hidden" id="rest-banner"></div>

      <div class="hud-bottom hud-chrome">
        <div class="hud-strip speed-strip">
          <span class="gear-badge" id="hud-gear">M1</span>
          <span class="speed-num" id="hud-speed">0</span>
          <span class="speed-unit">KM/H</span>
          <span class="rpm-track" aria-hidden="true"><span class="rpm-fill" id="hud-rpm-fill"></span></span>
          <span class="distance-value" id="hud-distance">0.0 km</span>
        </div>

        <div class="hud-right-stack ${this.helpDrawerOpen ? '' : 'hidden'}" id="help-drawer">
          <div class="hud-row" id="cockpit-pills"></div>
          <div class="hud-strip keybind-strip">
            ${
              isDriver
                ? `<span><b>WASD</b> Sürüş</span>${
                    state.config.transmission === 'manual'
                      ? `<span><b>Shift/Z</b> Vites</span>`
                      : ''
                  }<span><b>C</b> Cruise</span><span><b>L</b> Far</span><span><b>K</b> Silecek</span><span><b>P</b> Parça</span><span><b>X</b> Cam</span><span><b>G</b> Gözlük</span><span><b>R</b> Sark</span>`
                : `<span><b>X</b> Cam Aç/Kapat</span><span><b>G</b> Gözlük</span><span><b>R / F</b> Camdan Sark</span>`
            }
          </div>
        </div>
      </div>

      ${this.restStopPanelOpen ? this.renderRestStopModal(state) : ''}
      ${this.pauseMenuOpen && !this.restStopPanelOpen ? this.renderPauseModal(state, inviteLink) : ''}
    `;

    this.lastPillsHtml = '';
    this.speedEl = this.root.querySelector('#hud-speed');
    this.gearEl = this.root.querySelector('#hud-gear');
    this.rpmBarEl = this.root.querySelector('#hud-rpm-fill');
    this.zoneEl = this.root.querySelector('#hud-zone');
    this.distanceEl = this.root.querySelector('#hud-distance');
    this.timerEl = this.root.querySelector('#hud-timer');
    this.clockEl = this.root.querySelector('#hud-clock');
    this.restBannerEl = this.root.querySelector('#rest-banner');
    this.cockpitPillsEl = this.root.querySelector('#cockpit-pills');

    this.updateCockpitPills(state, state.vehicle);
    this.updateRestStopBanner();
    this.bindEvents();
  }

  private renderRestStopModal(state: RoomState): string {
    const driverSeat = getDriverSeat(state.config.steeringSide);
    const occupantBySeat = new Map(Object.values(state.players).map((p) => [p.seat, p]));

    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <span class="lobby-badge">MOLA NOKTASI</span>
              <h2>${this.escapeHtml(this.restStopStatus?.stopName || 'Gece Molası')}</h2>
            </div>
            <button class="primary-btn small" id="leave-reststop-btn">YOLA DEVAM ET</button>
          </div>

          <div class="modal-section">
            <h3>KOLTUK & SÜRÜCÜ DEVRİ</h3>
            <p class="muted">
              Boş koltuklara anında geçebilirsin. Dolu direksiyon koltuğu (${SEAT_LABELS[driverSeat]}) için mevcut sürücüye onay isteği gider.
            </p>
            <div class="seat-grid">
              ${SEAT_ORDER.map((seat) => {
                const occ = occupantBySeat.get(seat);
                const isMine = occ?.id === this.network.localPlayerId;
                const isDriverSeat = seat === driverSeat;
                return `
                  <button
                    class="seat-btn ${isMine ? 'mine' : ''} ${isDriverSeat ? 'driver-seat' : ''}"
                    data-target-seat="${seat}"
                  >
                    <strong>${SEAT_LABELS[seat]} ${isDriverSeat ? '· DİREKSİYON' : ''}</strong>
                    <span>${occ ? this.escapeHtml(occ.name) : 'Boş Koltuk'}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div class="modal-section">
            <h3 id="rest-clock-heading">GÜNÜN SAATİ (${this.formatNightHour(state.nightHour)})</h3>
            <input
              type="range"
              id="night-hour-slider"
              min="0"
              max="24"
              step="0.25"
              value="${state.nightHour.toFixed(2)}"
            />
            <div class="slider-labels">
              <span>00:00 Gece</span>
              <span>06:30 Gün Doğumu</span>
              <span>13:00 Gündüz</span>
              <span>18:00 Gün Batımı</span>
              <span>21:30 Akşam</span>
            </div>
            <div class="chip-row four" style="margin-top: 10px">
              <button type="button" class="opt-chip" data-preset-hour="6.5">Gün Doğumu</button>
              <button type="button" class="opt-chip" data-preset-hour="13">Gündüz</button>
              <button type="button" class="opt-chip" data-preset-hour="18">Gün Batımı</button>
              <button type="button" class="opt-chip" data-preset-hour="21.5">Mor Gece</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderPauseModal(state: RoomState, inviteLink: string | null): string {
    const volPct = this.muted ? 0 : Math.round(this.volume * 100);
    return `
      <div class="modal-backdrop pause-backdrop" id="pause-modal">
        <div class="modal-card pause-card">
          <div class="modal-header">
            <div>
              <span class="lobby-badge">CHILL DRIVE · HIZLI MENÜ</span>
              <h2>Yolculuk Menüsü</h2>
            </div>
            <span class="strip-badge">${this.network.isDriver ? 'SÜRÜCÜ' : 'YOLCU'}</span>
          </div>

          <button type="button" class="launch-btn pause-resume-btn" id="pause-resume-btn">
            <span class="play-tri">▶</span> DEVAM ET
          </button>

          <div class="pause-controls">
            <div class="pause-row">
              <div class="pause-row-text">
                <strong>Performans Modu</strong>
                <span>Bloom, Dikiz Aynası kapalı · 320m görüş</span>
              </div>
              <button type="button" class="mini-btn ${this.performanceMode ? 'accent' : ''}" id="pause-toggle-perf">
                ${this.performanceMode ? 'AÇIK' : 'KAPALI'}
              </button>
            </div>

            <div class="pause-row pause-row-col">
              <div class="pause-row-head">
                <strong>Ses Seviyesi</strong>
                <span id="pause-volume-pct">${volPct}%</span>
              </div>
              <div class="pause-vol-line">
                <input
                  type="range"
                  id="pause-volume-slider"
                  class="volume-slider"
                  min="0"
                  max="100"
                  step="1"
                  value="${volPct}"
                />
                <button type="button" class="mini-btn" id="pause-toggle-mute">
                  ${this.muted ? 'SESİ AÇ' : 'SESSİZ'}
                </button>
              </div>
            </div>
          </div>

          <div class="pause-actions">
            <button type="button" class="topbar-btn pause-action-btn spotify-pause-btn" id="pause-open-spotify">
              ♪ SPOTIFY CARPLAY [J]
            </button>
            ${
              inviteLink
                ? `
              <button type="button" class="topbar-btn pause-action-btn" id="pause-copy-invite">
                ${this.copiedFeedback ? '✓ DAVET LİNKİ KOPYALANDI' : `ODA LİNKİNİ KOPYALA (${this.escapeHtml(state.roomCode)})`}
              </button>
            `
                : ''
            }
            <button type="button" class="topbar-btn pause-leave-btn" id="pause-leave-btn">
              ODADAN ÇIK / LOBİYE DÖN
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(): void {
    const copyInviteAction = async () => {
      const link = this.network.getInviteLink() ?? this.inviteToastLink;
      if (!link) return;
      try {
        await navigator.clipboard.writeText(link);
        this.copiedFeedback = true;
        this.renderShell();
        setTimeout(() => {
          this.copiedFeedback = false;
          this.renderShell();
        }, 2000);
      } catch {
        window.prompt('Davet linkini kopyala:', link);
      }
    };

    this.root.querySelector('#copy-invite-btn')?.addEventListener('click', copyInviteAction);
    this.root.querySelector('#toast-copy-invite')?.addEventListener('click', copyInviteAction);
    this.root.querySelector('#toast-close-btn')?.addEventListener('click', () => {
      this.inviteToastDismissed = true;
      this.renderShell();
    });

    this.root.querySelector('#approve-driver-transfer')?.addEventListener('click', () => {
      if (!this.pendingDriverTransfer) return;
      const reqId = this.pendingDriverTransfer.requesterId;
      this.pendingDriverTransfer = null;
      this.network.respondDriverTransfer(reqId, true);
      this.renderShell();
    });

    this.root.querySelector('#reject-driver-transfer')?.addEventListener('click', () => {
      if (!this.pendingDriverTransfer) return;
      const reqId = this.pendingDriverTransfer.requesterId;
      this.pendingDriverTransfer = null;
      this.network.respondDriverTransfer(reqId, false);
      this.renderShell();
    });

    this.root.querySelector('#toggle-perf-btn')?.addEventListener('click', () => {
      this.performanceMode = this.callbacks.onTogglePerformanceMode();
      this.renderShell();
    });

    this.root.querySelector('#pause-resume-btn')?.addEventListener('click', () => {
      this.callbacks.onResumeFromPause();
    });

    this.root.querySelector('#pause-toggle-perf')?.addEventListener('click', () => {
      this.performanceMode = this.callbacks.onTogglePerformanceMode();
      this.renderShell();
    });

    this.root.querySelector('#pause-toggle-mute')?.addEventListener('click', () => {
      this.muted = this.callbacks.onToggleMute();
      this.renderShell();
    });

    const pauseVolSlider = this.root.querySelector<HTMLInputElement>('#pause-volume-slider');
    pauseVolSlider?.addEventListener('input', () => {
      const vol = Math.max(0, Math.min(1, Number(pauseVolSlider.value) / 100));
      this.volume = vol;
      this.muted = vol <= 0.001;
      this.callbacks.onVolumeChange(vol);
      const pct = this.root.querySelector<HTMLElement>('#pause-volume-pct');
      if (pct) pct.textContent = `${Math.round(vol * 100)}%`;
    });

    this.root.querySelector('#pause-copy-invite')?.addEventListener('click', copyInviteAction);

    this.root.querySelector('#pause-open-spotify')?.addEventListener('click', () => {
      this.callbacks.onOpenSpotify();
    });

    this.root.querySelector('#open-spotify-btn')?.addEventListener('click', () => {
      this.callbacks.onOpenSpotify();
    });

    this.root.querySelector('#pause-leave-btn')?.addEventListener('click', () => {
      this.callbacks.onLeaveSession();
    });

    this.root.querySelector('#toggle-rain-btn')?.addEventListener('click', () => {
      this.raining = this.callbacks.onToggleRain();
      this.renderShell();
    });

    this.root.querySelector('#toggle-mute-btn')?.addEventListener('click', () => {
      this.muted = this.callbacks.onToggleMute();
      this.renderShell();
    });

    const hudVolSlider = this.root.querySelector<HTMLInputElement>('#hud-volume-slider');
    hudVolSlider?.addEventListener('input', () => {
      const vol = Math.max(0, Math.min(1, Number(hudVolSlider.value) / 100));
      this.volume = vol;
      this.muted = vol <= 0.001;
      this.callbacks.onVolumeChange(vol);
      const muteBtn = this.root.querySelector<HTMLButtonElement>('#toggle-mute-btn');
      if (muteBtn) {
        muteBtn.classList.toggle('on', !this.muted);
        muteBtn.textContent = this.muted ? 'SESSİZ' : 'SES';
      }
    });

    this.root.querySelector('#summon-reststop-btn')?.addEventListener('click', () => {
      this.callbacks.onSummonRestStop();
    });

    this.root.querySelector('#toggle-help-btn')?.addEventListener('click', () => {
      this.toggleMinimalMode();
    });

    this.root.querySelector('#leave-reststop-btn')?.addEventListener('click', () => {
      this.callbacks.onLeaveRestStop();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-target-seat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetSeat = btn.dataset.targetSeat as SeatId;
        this.bus.emit('reststop:changeSeat', { targetSeat });
      });
    });

    const slider = this.root.querySelector<HTMLInputElement>('#night-hour-slider');
    slider?.addEventListener('input', () => {
      const raw = Number(slider.value);
      this.bus.emit('reststop:changeNightHour', { nightHour: raw % 24 });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-preset-hour]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hour = Number(btn.dataset.presetHour);
        if (Number.isFinite(hour)) {
          this.bus.emit('reststop:changeNightHour', { nightHour: hour % 24 });
        }
      });
    });
  }

  private updateRestStopBanner(): void {
    if (!this.restBannerEl) return;
    if (!this.restStopStatus || !this.restStopStatus.approaching || this.restStopStatus.active) {
      this.restBannerEl.classList.add('hidden');
      return;
    }

    const meters = Math.max(0, Math.round(this.restStopStatus.distanceMeters));
    const canStopNow = meters <= 45;
    this.restBannerEl.classList.remove('hidden');
    this.restBannerEl.innerHTML = `
      <span>MOLA: <strong>${this.escapeHtml(this.restStopStatus.stopName)}</strong> (${meters} m)</span>
      ${
        canStopNow
          ? `<button class="mini-btn accent" id="enter-reststop-btn">DURAKLA [E]</button>`
          : `<small>Mola için yaklaşırken yavaşla</small>`
      }
    `;

    this.restBannerEl.querySelector('#enter-reststop-btn')?.addEventListener('click', () => {
      this.callbacks.onEnterRestStop();
    });
  }

  private updateCockpitPills(state: RoomState, telemetry: VehicleTelemetry): void {
    if (!this.cockpitPillsEl) return;
    const { cockpit } = state;
    const localId = this.network.localPlayerId;
    const localSeat = this.network.localSeat;

    const headlightLabel =
      cockpit.flashing
        ? 'SELEKTÖR'
        : cockpit.headlights === 'high'
          ? 'UZUN FAR'
          : cockpit.headlights === 'low'
            ? 'KISA FAR'
            : 'FAR KAPALI';

    const pills: string[] = [
      `<span class="pill ${cockpit.headlights !== 'off' || cockpit.flashing ? 'lit' : ''}">${headlightLabel}</span>`,
      `<span class="pill ${cockpit.wipersOn ? 'lit' : ''}">SİLECEK: ${cockpit.wipersOn ? 'AÇIK' : 'KAPALI'}</span>`,
    ];

    if (telemetry.cruiseControl) {
      pills.push(`<span class="pill accent">CRUISE AKTİF</span>`);
    }
    if (localId && (cockpit.sunglassesWearing?.[localId] || cockpit.sunglassesWearerId === localId)) {
      pills.push(`<span class="pill lit">GÖZLÜK</span>`);
    }
    if (localSeat && cockpit.windowsOpen[localSeat]) {
      const leaning = Boolean(localId && cockpit.leaningOut[localId]);
      pills.push(`<span class="pill lit">CAM AÇIK${leaning ? ' · SARKILI' : ''}</span>`);
    }
    if (localSeat && isRearSeat(localSeat) && localId && cockpit.holdingHandle[localId]) {
      pills.push(`<span class="pill lit">TUTAMAK</span>`);
    }

    const nextHtml = pills.join('');
    if (nextHtml !== this.lastPillsHtml) {
      this.lastPillsHtml = nextHtml;
      this.cockpitPillsEl.innerHTML = nextHtml;
    }
  }

  private formatNightHour(hour: number): string {
    const normalized = ((hour % 24) + 24) % 24;
    const h = Math.floor(normalized);
    const m = Math.round((normalized - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m === 60 ? 0 : m).padStart(2, '0')}`;
  }

  private formatDuration(totalSeconds: number): string {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

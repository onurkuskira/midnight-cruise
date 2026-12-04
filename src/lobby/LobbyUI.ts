import {
  CAR_COLORS,
  DURATION_OPTIONS,
  SEAT_LABELS,
  SEAT_ORDER,
  SPEED_PROFILES,
  getDriverSeat,
} from '../shared/constants.ts';
import type {
  DurationOption,
  GameMode,
  RoomConfig,
  RoomPreviewInfo,
  SeatId,
  SpeedProfile,
  StartZone,
  SteeringSide,
  TransmissionMode,
} from '../shared/types.ts';

export interface LobbyUICallbacks {
  onStartGame: (config: RoomConfig) => void;
  onJoinRoom: (roomCode: string, playerName: string, preferredSeat?: SeatId) => void;
  onPreviewColorChange: (hex: string) => void;
  onVolumeChange: (volume: number) => void;
}

/**
 * Chill Drive rafine lobi arayüzü:
 * - Manuel (5+N) / Otomatik şanzıman, rota, ses seviyesi ve gövde boya seçimi
 * - Sade üstten görünüm Cabrio kabin şeması
 */
export class LobbyUI {
  private readonly root: HTMLElement;
  private readonly callbacks: LobbyUICallbacks;

  private joinDrawerOpen = false;
  private selectedMode: GameMode = 'solo';
  private playerName = 'Yolcu';
  private unlimitedTime = true;
  private durationMinutes: DurationOption = 0;
  private carColor = CAR_COLORS[0].hex;
  private speedProfile: SpeedProfile = 'normal';
  private steeringSide: SteeringSide = 'left';
  private transmission: TransmissionMode = 'manual';
  private startZone: StartZone = 'city';
  private masterVolume = 0.75;
  private joinCode = '';
  private joinPreview: RoomPreviewInfo | null = null;
  private joinPreviewNotFound = false;
  private preferredJoinSeat: SeatId | undefined = undefined;
  private errorMessage = '';

  constructor(
    root: HTMLElement,
    callbacks: LobbyUICallbacks,
    initialRoomCode?: string,
    initialVolume = 0.75,
  ) {
    this.root = root;
    this.callbacks = callbacks;
    this.masterVolume = Math.max(0, Math.min(1, initialVolume));

    if (initialRoomCode) {
      this.joinCode = initialRoomCode.toUpperCase();
      this.joinDrawerOpen = true;
      void this.loadRoomPreview(this.joinCode);
    }

    this.render();
  }

  private async loadRoomPreview(code: string): Promise<void> {
    const clean = code.trim().toUpperCase();
    if (clean.length < 4) {
      this.joinPreview = null;
      this.joinPreviewNotFound = false;
      return;
    }
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(clean)}`);
      if (!res.ok) {
        this.joinPreview = null;
        this.joinPreviewNotFound = true;
      } else {
        this.joinPreview = (await res.json()) as RoomPreviewInfo;
        this.joinPreviewNotFound = false;
        const occupied = new Set(this.joinPreview.occupiedSeats);
        if (!this.preferredJoinSeat || occupied.has(this.preferredJoinSeat)) {
          const driverSeat = getDriverSeat(this.joinPreview.steeringSide);
          this.preferredJoinSeat =
            SEAT_ORDER.find((s) => s !== driverSeat && !occupied.has(s)) ??
            SEAT_ORDER.find((s) => !occupied.has(s));
        }
      }
      if (this.joinDrawerOpen) {
        this.render();
      }
    } catch {
      this.joinPreview = null;
    }
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  setError(message: string): void {
    this.errorMessage = message;
    this.render();
  }

  private render(): void {
    const activePaint = CAR_COLORS.find((c) => c.hex === this.carColor) ?? CAR_COLORS[0];

    this.root.innerHTML = `
      <div class="editorial-lobby">
        <header class="top-brand-bar">
          <div class="brand-wrap">
            <span class="brand-logo-badge" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                <circle cx="12" cy="12" r="10.5" fill="#1ed760" />
                <circle cx="12" cy="12" r="6.4" stroke="#0c0e12" stroke-width="1.9" />
                <circle cx="12" cy="12" r="1.8" fill="#0c0e12" />
                <line x1="5.8" y1="12" x2="10.2" y2="12" stroke="#0c0e12" stroke-width="1.7" stroke-linecap="round" />
                <line x1="13.8" y1="12" x2="18.2" y2="12" stroke="#0c0e12" stroke-width="1.7" stroke-linecap="round" />
                <line x1="12" y1="13.8" x2="12" y2="18.2" stroke="#0c0e12" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </span>
            <div class="brand-title-stack">
              <div class="brand-title">CHILL DRIVE</div>
              <div class="brand-sub">CABRİO · YOLCULUK</div>
            </div>
          </div>
          <div class="top-brand-actions">
            <button type="button" class="topbar-btn ${this.joinDrawerOpen ? 'active' : ''}" data-action="toggle-join">
              ${this.joinDrawerOpen ? '← ODA KURULUMU' : 'DAVET KODUYLA KATIL'}
            </button>
          </div>
        </header>

        <div class="lobby-workspace">
          <aside class="config-panel">
            ${this.errorMessage ? `<div class="lobby-error">${this.escapeHtml(this.errorMessage)}</div>` : ''}
            ${this.joinDrawerOpen ? this.renderJoinPanel() : this.renderConfigPanel(activePaint.label, activePaint.finish)}
          </aside>

          <section class="blueprint-card">
            <div class="jam-header">
              <span class="jam-badge"><span class="jam-pulse"></span> 1968 GT Cabrio · Kabin Krokisi</span>
              <span class="bp-steer-pill">${this.steeringSide === 'left' ? 'SOL · LHD' : 'SAĞ · RHD'}</span>
            </div>
            <div class="blueprint-body">
              <div class="blueprint-stage">
                ${this.renderCarBlueprintSvg()}
              </div>
              <div class="blueprint-roster">
                <div class="bp-roster-title">KOLTUK DÜZENİ</div>
                ${this.renderCabinRosterList()}
                <div class="bp-paint-tag">
                  <span class="bp-paint-dot" style="background:${activePaint.hex}"></span>
                  <span>${this.escapeHtml(activePaint.label)}</span>
                </div>
              </div>
            </div>
            <div class="blueprint-footer">
              <div class="bp-invite">
                <span class="bp-label">OTURUM:</span>
                <span class="bp-pill">
                  ${
                    this.selectedMode === 'multiplayer'
                      ? 'DAVET LİNKİ (BAŞLATINCA ÜRETİLİR)'
                      : 'SOLO + 3 YOL ARKADAŞI'
                  }
                </span>
              </div>
              <div class="bp-members">
                KABİN: <strong>${this.selectedMode === 'multiplayer' ? '1 / 5' : '4 / 5'}</strong>
              </div>
            </div>
          </section>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderConfigPanel(paintLabel: string, paintFinish: string): string {
    const volPct = Math.round(this.masterVolume * 100);
    return `
      <form id="customize-form" class="editorial-form">
        <div class="config-hero-head">
          <span class="config-eyebrow">1968 GT CABRİO · KONFİGÜRATÖR</span>
          <h1 class="config-title">Yolculuğu Kur</h1>
        </div>

        <div class="row-inline">
          <span class="row-label">SÜRÜCÜ</span>
          <input
            type="text"
            name="playerName"
            class="inline-input"
            maxlength="20"
            required
            value="${this.escapeHtml(this.playerName)}"
            placeholder="İsmini yaz..."
          />
        </div>

        <div class="row-inline">
          <span class="row-label">OTURUM</span>
          <div class="mode-toggle">
            <button type="button" class="mode-tab ${this.selectedMode === 'solo' ? 'active' : ''}" data-mode="solo">
              TEK KİŞİLİK
            </button>
            <button type="button" class="mode-tab ${this.selectedMode === 'multiplayer' ? 'active' : ''}" data-mode="multiplayer">
              ÇOK OYUNCULU
            </button>
          </div>
        </div>

        <div class="row-inline">
          <span class="row-label">ŞANZIMAN</span>
          <div class="mode-toggle">
            <button type="button" class="mode-tab ${this.transmission === 'manual' ? 'active' : ''}" data-trans="manual">
              MANUEL 5+N
            </button>
            <button type="button" class="mode-tab ${this.transmission === 'automatic' ? 'active' : ''}" data-trans="automatic">
              OTOMATİK
            </button>
          </div>
        </div>

        <div class="row-inline">
          <span class="row-label">ROTA</span>
          <div class="mode-toggle">
            <button type="button" class="mode-tab ${this.startZone === 'city' ? 'active' : ''}" data-zone="city">
              ŞEHİR (5 DK)
            </button>
            <button type="button" class="mode-tab ${this.startZone === 'scenic' ? 'active' : ''}" data-zone="scenic">
              OTOBAN & DAĞ
            </button>
          </div>
        </div>

        <div class="divider"></div>

        <div class="row-inline">
          <span class="row-label">SÜRE</span>
          <div class="toggle-group">
            <span class="sub-chip">${this.unlimitedTime ? 'SINIRSIZ' : `${this.durationMinutes} DK`}</span>
            <button
              type="button"
              class="pill-switch ${this.unlimitedTime ? 'on' : ''}"
              data-action="toggle-unlimited"
              aria-label="Sınırsız süre"
            >
              <span class="knob"></span>
            </button>
          </div>
        </div>

        ${
          !this.unlimitedTime
            ? `
          <div class="chip-row">
            ${DURATION_OPTIONS.filter((o) => o.value !== 0)
              .map(
                (opt) => `
              <button
                type="button"
                class="opt-chip ${this.durationMinutes === opt.value ? 'active' : ''}"
                data-duration="${opt.value}"
              >${opt.label}</button>
            `,
              )
              .join('')}
          </div>
        `
            : ''
        }

        <div class="divider"></div>

        <div class="row-inline">
          <span class="row-label">GÖVDE · ${paintLabel.toUpperCase()}</span>
          <span class="paint-caption">${paintFinish}</span>
        </div>
        <div class="swatch-row">
          ${CAR_COLORS.map(
            (c) => `
            <button
              type="button"
              class="paint-dot ${this.carColor === c.hex ? 'active' : ''}"
              data-color="${c.hex}"
              title="${c.label} (${c.finish})"
              style="--swatch:${c.hex}"
            ></button>
          `,
          ).join('')}
        </div>

        <div class="row-inline">
          <span class="row-label">HIZ LİMİTİ</span>
          <span class="sub-chip">${SPEED_PROFILES[this.speedProfile].label.toUpperCase()}</span>
        </div>
        <div class="chip-row four">
          ${(['unlimited', 'fast', 'normal', 'chill'] as SpeedProfile[])
            .map(
              (sp) => `
            <button
              type="button"
              class="opt-chip ${this.speedProfile === sp ? 'active' : ''}"
              data-speed="${sp}"
            >${SPEED_PROFILES[sp].shortLabel}</button>
          `,
            )
            .join('')}
        </div>

        <div class="row-inline">
          <span class="row-label">DİREKSİYON</span>
          <div class="mode-toggle">
            <button
              type="button"
              class="mode-tab ${this.steeringSide === 'left' ? 'active' : ''}"
              data-steering="left"
            >
              SOL (LHD)
            </button>
            <button
              type="button"
              class="mode-tab ${this.steeringSide === 'right' ? 'active' : ''}"
              data-steering="right"
            >
              SAĞ (RHD)
            </button>
          </div>
        </div>

        <div class="row-inline">
          <span class="row-label">SES SEVİYESİ</span>
          <div class="volume-control">
            <input
              type="range"
              id="lobby-volume-slider"
              class="volume-slider"
              min="0"
              max="100"
              step="1"
              value="${volPct}"
              aria-label="Ses seviyesi"
            />
            <span class="volume-pct" id="lobby-volume-pct">${volPct}%</span>
          </div>
        </div>

        <button type="submit" class="launch-btn">
          <span class="play-tri">▶</span>
          ${this.selectedMode === 'solo' ? 'YOLA ÇIK' : 'YOLCULUĞU BAŞLAT'}
        </button>
      </form>
    `;
  }

  private renderJoinPanel(): string {
    const preview = this.joinPreview;
    const occupantBySeat = new Map(preview?.players.map((p) => [p.seat, p]) ?? []);
    const driverSeat = preview ? getDriverSeat(preview.steeringSide) : 'front-left';

    return `
      <form id="join-form" class="editorial-form">
        <div class="config-hero-head">
          <span class="config-eyebrow">ÇOK OYUNCULU · CANLI DAVET</span>
          <h1 class="config-title">Araca Katıl</h1>
        </div>

        <div class="row-inline">
          <span class="row-label">ODA KODU</span>
          <input
            type="text"
            name="roomCode"
            class="inline-input code"
            maxlength="8"
            required
            value="${this.escapeHtml(this.joinCode)}"
            placeholder="Örn: A7K9P2"
          />
        </div>

        <div class="row-inline">
          <span class="row-label">OYUNCU İSMİ</span>
          <input
            type="text"
            name="playerName"
            class="inline-input"
            maxlength="20"
            required
            value="${this.escapeHtml(this.playerName)}"
            placeholder="İsmini yaz..."
          />
        </div>

        ${
          preview
            ? `
          <div class="join-room-status">
            <span class="jam-badge"><span class="jam-pulse"></span> Oda ${this.escapeHtml(preview.roomCode)} Aktif</span>
            <span class="paint-caption">${preview.playerCount} / ${preview.maxPlayers} kişi · Sürücü: ${this.escapeHtml(preview.driverName)}</span>
          </div>
          <div class="join-seat-picker">
            ${SEAT_ORDER.map((seat) => {
              const occ = occupantBySeat.get(seat);
              const isSelected = !occ && this.preferredJoinSeat === seat;
              const isDrv = seat === driverSeat;
              return `
                <button
                  type="button"
                  class="join-seat-chip ${occ ? 'taken' : ''} ${isSelected ? 'active' : ''}"
                  data-join-seat="${seat}"
                  ${occ ? 'disabled' : ''}
                >
                  <strong>${SEAT_LABELS[seat]}${isDrv ? ' · Sürücü' : ''}</strong>
                  <span>${occ ? this.escapeHtml(occ.name) : isSelected ? 'Seçildi' : 'Boş Koltuk'}</span>
                </button>
              `;
            }).join('')}
          </div>
        `
            : this.joinPreviewNotFound && this.joinCode.length >= 4
              ? `<p class="paint-caption">Bu kodla açık bir oda bulunamadı. Sürücüden güncel linki isteyebilirsin.</p>`
              : `<p class="paint-caption">Sürücü arkadaşından aldığın 6 haneli oda kodunu gir veya davet linkiyle doğrudan boş koltuğa yerleş.</p>`
        }

        <button type="submit" class="launch-btn">
          <span class="play-tri">▶</span> ARACA BİN
        </button>
      </form>
    `;
  }

  private renderCabinRosterList(): string {
    const isLeft = this.steeringSide === 'left';
    const isSolo = this.selectedMode === 'solo';
    const seats: Array<{ label: string; role: string; color: string; occupied: boolean }> = [
      {
        label: 'Ön Sol',
        role: isLeft ? 'Sürücü' : isSolo ? 'Yol Arkadaşı' : 'Boş Koltuk',
        color: isLeft ? '#1ed760' : isSolo ? '#c084fc' : 'rgba(255,255,255,0.22)',
        occupied: isLeft || isSolo,
      },
      {
        label: 'Ön Sağ',
        role: !isLeft ? 'Sürücü' : isSolo ? 'Yol Arkadaşı' : 'Boş Koltuk',
        color: !isLeft ? '#1ed760' : isSolo ? '#c084fc' : 'rgba(255,255,255,0.22)',
        occupied: !isLeft || isSolo,
      },
      {
        label: 'Arka Sol',
        role: isSolo ? 'Yol Arkadaşı' : 'Boş Koltuk',
        color: isSolo ? '#38bdf8' : 'rgba(255,255,255,0.22)',
        occupied: isSolo,
      },
      {
        label: 'Arka Orta',
        role: 'Boş Koltuk',
        color: 'rgba(255,255,255,0.22)',
        occupied: false,
      },
      {
        label: 'Arka Sağ',
        role: isSolo ? 'Yol Arkadaşı' : 'Boş Koltuk',
        color: isSolo ? '#f59e0b' : 'rgba(255,255,255,0.22)',
        occupied: isSolo,
      },
    ];

    return `
      <ul class="bp-seat-list">
        ${seats
          .map(
            (s) => `
          <li class="bp-seat-row ${s.occupied ? 'occupied' : ''}">
            <span class="bp-seat-dot" style="background:${s.color};${s.role === 'Sürücü' ? 'box-shadow:0 0 8px #1ed760;' : ''}"></span>
            <span class="bp-seat-name">${s.label}</span>
            <span class="bp-seat-role">${s.role}</span>
          </li>
        `,
          )
          .join('')}
      </ul>
    `;
  }

  /**
   * Dikey BURUN YUKARI (↑) kuşbakışı 1968 Klasik GT Cabrio krokisi:
   * - Burun yukarı baktığı için SOL (LHD) gerçekten solda, SAĞ (RHD) gerçekten sağdadır!
   * - Seçilen gövde boyasına (this.carColor) anında boyanır; uzun kaput + orta krom şerit,
   *   4 yuvarlak klasik far, krom tampon & tampon babaları, kurşun yan aynalar, kavisli ön cam,
   *   ceviz konsol + 3 kollu direksiyon, konyak deri koltuklar, çift krom roll-hoop ve 4 egzoz ucuyla
   *   3B Cabrio modelimizin birebir üstten silüetidir.
   */
  private renderCarBlueprintSvg(): string {
    const isLeft = this.steeringSide === 'left';
    const driverX = isLeft ? 74 : 126;
    const passengerX = isLeft ? 126 : 74;
    const isSolo = this.selectedMode === 'solo';
    const paint = this.carColor;

    return `
      <svg class="car-blueprint-svg" viewBox="0 0 200 326" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="cabrioPaint" x1="36" y1="22" x2="164" y2="306" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="${paint}" />
            <stop offset="50%" stop-color="${paint}" />
            <stop offset="100%" stop-color="#0b0d14" />
          </linearGradient>
          <linearGradient id="paintGloss" x1="36" y1="40" x2="164" y2="40" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#000000" stop-opacity="0.34" />
            <stop offset="22%" stop-color="#ffffff" stop-opacity="0.18" />
            <stop offset="50%" stop-color="#ffffff" stop-opacity="0.06" />
            <stop offset="78%" stop-color="#ffffff" stop-opacity="0.16" />
            <stop offset="100%" stop-color="#000000" stop-opacity="0.38" />
          </linearGradient>
          <linearGradient id="windshieldGlass" x1="48" y1="116" x2="152" y2="146" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#93c5fd" stop-opacity="0.34" />
            <stop offset="48%" stop-color="#e0f2fe" stop-opacity="0.12" />
            <stop offset="100%" stop-color="#c084fc" stop-opacity="0.30" />
          </linearGradient>
          <linearGradient id="walnutDash" x1="52" y1="138" x2="148" y2="138" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#4e2412" />
            <stop offset="50%" stop-color="#7c3a1d" />
            <stop offset="100%" stop-color="#4e2412" />
          </linearGradient>
          <radialGradient id="activeDriverHalo" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stop-color="#1ed760" stop-opacity="0.50" />
            <stop offset="100%" stop-color="#1ed760" stop-opacity="0" />
          </radialGradient>
        </defs>

        <!-- Üst yön işareti (ÖN ↑) -->
        <text x="100" y="10" text-anchor="middle" fill="rgba(255,255,255,0.34)" font-size="7.5" font-weight="700" letter-spacing="2">ÖN ↑</text>

        <!-- 4 Klasik Lastik (çamurluk içlerine hizalı) -->
        <rect x="28" y="64" width="11" height="44" rx="4.5" fill="#0d0f15" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
        <rect x="161" y="64" width="11" height="44" rx="4.5" fill="#0d0f15" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
        <rect x="28" y="220" width="11" height="44" rx="4.5" fill="#0d0f15" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
        <rect x="161" y="220" width="11" height="44" rx="4.5" fill="#0d0f15" stroke="rgba(255,255,255,0.22)" stroke-width="1" />

        <!-- 4 Krom Egzoz Ucu (Arka tampon altında) -->
        <rect x="57" y="305" width="5" height="9" rx="2" fill="#cbd5e1" />
        <rect x="65" y="305" width="5" height="9" rx="2" fill="#cbd5e1" />
        <rect x="130" y="305" width="5" height="9" rx="2" fill="#cbd5e1" />
        <rect x="138" y="305" width="5" height="9" rx="2" fill="#cbd5e1" />

        <!-- Ön & Arka Krom Tamponlar + Çift Dikey Babalar -->
        <rect x="40" y="18" width="120" height="6.5" rx="3.2" fill="#dce3ee" />
        <rect x="68" y="15" width="5.5" height="10" rx="2" fill="#f1f5f9" />
        <rect x="126.5" y="15" width="5.5" height="10" rx="2" fill="#f1f5f9" />

        <rect x="42" y="300" width="116" height="6.5" rx="3.2" fill="#dce3ee" />
        <rect x="70" y="299" width="5.5" height="10" rx="2" fill="#f1f5f9" />
        <rect x="124.5" y="299" width="5.5" height="10" rx="2" fill="#f1f5f9" />

        <!-- 1968 Klasik GT Cabrio Gövde Silüeti (seçilen boyaya canlı boyanır) -->
        <path
          d="M44 34
             C46 25, 62 23, 100 23
             C138 23, 154 25, 156 34
             L162 56
             C166 76, 165 102, 160 124
             L160 206
             C165 228, 165 256, 159 282
             C156 294, 144 300, 100 300
             C56 300, 44 294, 41 282
             C35 256, 35 228, 40 206
             L40 124
             C35 102, 34 76, 38 56 Z"
          fill="url(#cabrioPaint)"
          stroke="rgba(255,255,255,0.42)"
          stroke-width="1.35"
        />
        <!-- Gövde boyası metalik parlaklık katmanı -->
        <path
          d="M44 34
             C46 25, 62 23, 100 23
             C138 23, 154 25, 156 34
             L162 56
             C166 76, 165 102, 160 124
             L160 206
             C165 228, 165 256, 159 282
             C156 294, 144 300, 100 300
             C56 300, 44 294, 41 282
             C35 256, 35 228, 40 206
             L40 124
             C35 102, 34 76, 38 56 Z"
          fill="url(#paintGloss)"
        />

        <!-- 4 Klasik Yuvarlak Ön Far (2'li çiftler) -->
        <circle cx="57" cy="28" r="5" fill="#fff5d6" stroke="#cbd5e1" stroke-width="1.1" />
        <circle cx="70" cy="28" r="4.4" fill="#fff5d6" stroke="#cbd5e1" stroke-width="1.1" />
        <circle cx="130" cy="28" r="4.4" fill="#fff5d6" stroke="#cbd5e1" stroke-width="1.1" />
        <circle cx="143" cy="28" r="5" fill="#fff5d6" stroke="#cbd5e1" stroke-width="1.1" />

        <!-- Uzun GT Kaput Çizgileri + İnce Orta Krom Şerit -->
        <path d="M56 38 L52 114 M144 38 L148 114" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
        <path d="M62 42 C62 72, 60 94, 58 112" stroke="rgba(0,0,0,0.28)" stroke-width="1" />
        <path d="M138 42 C138 72, 140 94, 142 112" stroke="rgba(0,0,0,0.28)" stroke-width="1" />
        <line x1="100" y1="32" x2="100" y2="112" stroke="rgba(241,245,249,0.72)" stroke-width="1.8" stroke-linecap="round" />

        <!-- Klasik Krom Kurşun Yan Aynalar -->
        <ellipse cx="32" cy="128" rx="6.5" ry="3.8" fill="#cbd5e1" stroke="#475569" stroke-width="0.9" />
        <ellipse cx="168" cy="128" rx="6.5" ry="3.8" fill="#cbd5e1" stroke="#475569" stroke-width="0.9" />

        <!-- Açık Tavan Cabrio Kabin Havuzu (Krom bel çizgili) -->
        <rect x="48" y="130" width="104" height="122" rx="16" fill="#11131b" stroke="rgba(226,232,240,0.45)" stroke-width="1.35" />

        <!-- Kavisli Panoramik Ön Cam + Krom Çerçeve -->
        <path
          d="M46 122 C66 111, 134 111, 154 122 L149 140 C130 131, 70 131, 51 140 Z"
          fill="url(#windshieldGlass)"
          stroke="#e2e8f0"
          stroke-width="1.5"
        />

        <!-- Ceviz Ön Göğüs Paneli (Walnut Dashboard) -->
        <path
          d="M52 138 C72 131, 128 131, 148 138 L148 152 L52 152 Z"
          fill="url(#walnutDash)"
          stroke="rgba(255,255,255,0.16)"
          stroke-width="0.9"
        />

        <!-- Orta Konsol + Ekran + Manuel Vites Topuzu -->
        <rect x="92" y="148" width="16" height="58" rx="5" fill="#231612" stroke="rgba(212,163,115,0.35)" stroke-width="0.9" />
        <rect x="95" y="151" width="10" height="7" rx="2" fill="#1ed760" fill-opacity="0.45" stroke="#1ed760" stroke-width="0.8" />
        <circle cx="100" cy="173" r="3.8" fill="#d4a373" stroke="#ffffff" stroke-width="0.9" />

        <!-- Klasik 3 Kollu Direksiyon Simidi (SOL LHD = solda, SAĞ RHD = sağda!) -->
        <circle cx="${driverX}" cy="156" r="11" stroke="#1ed760" stroke-width="2.1" />
        <circle cx="${driverX}" cy="156" r="2.8" fill="#1ed760" />
        <line x1="${driverX - 9.5}" y1="156" x2="${driverX + 9.5}" y2="156" stroke="#1ed760" stroke-width="1.2" />
        <line x1="${driverX}" y1="156" x2="${driverX}" y2="165.5" stroke="#1ed760" stroke-width="1.2" />

        <!-- Sürücü Koltuğu (Canlı Yeşil Hale + Konyak Deri Bucket Koltuk) -->
        <circle cx="${driverX}" cy="186" r="24" fill="url(#activeDriverHalo)" />
        <rect x="${driverX - 16}" y="168" width="32" height="36" rx="8" fill="#6b341c" stroke="#1ed760" stroke-width="1.75" />
        <rect x="${driverX - 11}" y="196" width="22" height="7.5" rx="3.5" fill="#1ed760" fill-opacity="0.72" />
        <circle cx="${driverX}" cy="183" r="5" fill="#ffffff" />

        <!-- Ön Yolcu Koltuğu (Konyak Deri Bucket Koltuk) -->
        <rect
          x="${passengerX - 16}"
          y="168"
          width="32"
          height="36"
          rx="8"
          fill="#5c2d18"
          stroke="${isSolo ? '#c084fc' : 'rgba(255,255,255,0.28)'}"
          stroke-width="1.25"
        />
        <rect x="${passengerX - 11}" y="196" width="22" height="7.5" rx="3.5" fill="#3a1c0f" />
        ${isSolo ? `<circle cx="${passengerX}" cy="183" r="4.5" fill="#c084fc" />` : ''}

        <!-- Arka 3'lü Deri Sıra (Sol, Orta, Sağ) -->
        <rect x="54" y="214" width="28" height="30" rx="6.5" fill="#522815" stroke="${isSolo ? '#38bdf8' : 'rgba(255,255,255,0.22)'}" stroke-width="1.15" />
        ${isSolo ? `<circle cx="68" cy="228" r="4" fill="#38bdf8" />` : ''}

        <rect x="86" y="214" width="28" height="30" rx="6.5" fill="#462212" stroke="rgba(255,255,255,0.18)" stroke-width="1" />

        <rect x="118" y="214" width="28" height="30" rx="6.5" fill="#522815" stroke="${isSolo ? '#f59e0b' : 'rgba(255,255,255,0.22)'}" stroke-width="1.15" />
        ${isSolo ? `<circle cx="132" cy="228" r="4" fill="#f59e0b" />` : ''}

        <!-- Çift Krom Cabrio Roll-Hoop + Arka Bagaj Çizgisi -->
        <path d="M58 248 C58 256, 82 256, 82 248" stroke="#e2e8f0" stroke-width="2.4" stroke-linecap="round" />
        <path d="M118 248 C118 256, 142 256, 142 248" stroke="#e2e8f0" stroke-width="2.4" stroke-linecap="round" />
        <path d="M56 266 L144 266" stroke="rgba(255,255,255,0.18)" stroke-width="1" />

        <!-- Klasik Geniş Kırmızı Stop Lambaları -->
        <rect x="49" y="294" width="28" height="4.5" rx="2" fill="#e11d48" />
        <rect x="123" y="294" width="28" height="4.5" rx="2" fill="#e11d48" />
      </svg>
    `;
  }

  private bindEvents(): void {
    this.root.querySelector('[data-action="toggle-join"]')?.addEventListener('click', () => {
      this.syncInputValues();
      this.errorMessage = '';
      this.joinDrawerOpen = !this.joinDrawerOpen;
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.selectedMode = btn.dataset.mode as GameMode;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-trans]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.transmission = btn.dataset.trans as TransmissionMode;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-zone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.startZone = btn.dataset.zone as StartZone;
        this.render();
      });
    });

    this.root.querySelector('[data-action="toggle-unlimited"]')?.addEventListener('click', () => {
      this.syncInputValues();
      this.unlimitedTime = !this.unlimitedTime;
      this.durationMinutes = this.unlimitedTime ? 0 : 30;
      this.render();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-duration]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.durationMinutes = Number(btn.dataset.duration) as DurationOption;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.carColor = btn.dataset.color ?? CAR_COLORS[0].hex;
        this.callbacks.onPreviewColorChange(this.carColor);
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.speedProfile = btn.dataset.speed as SpeedProfile;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-steering]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.steeringSide = btn.dataset.steering as SteeringSide;
        this.render();
      });
    });

    const volSlider = this.root.querySelector<HTMLInputElement>('#lobby-volume-slider');
    const volLabel = this.root.querySelector<HTMLElement>('#lobby-volume-pct');
    volSlider?.addEventListener('input', () => {
      const pct = Math.max(0, Math.min(100, Number(volSlider.value)));
      this.masterVolume = pct / 100;
      if (volLabel) volLabel.textContent = `${pct}%`;
      this.callbacks.onVolumeChange(this.masterVolume);
    });

    const customizeForm = this.root.querySelector<HTMLFormElement>('#customize-form');
    customizeForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.syncInputValues();
      this.errorMessage = '';
      this.callbacks.onStartGame({
        mode: this.selectedMode,
        playerName: this.playerName.trim() || 'Yolcu',
        durationMinutes: this.unlimitedTime ? 0 : this.durationMinutes,
        carColor: this.carColor,
        speedProfile: this.speedProfile,
        steeringSide: this.steeringSide,
        transmission: this.transmission,
        startZone: this.startZone,
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-join-seat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.syncInputValues();
        this.preferredJoinSeat = btn.dataset.joinSeat as SeatId;
        this.render();
      });
    });

    const roomCodeInput = this.root.querySelector<HTMLInputElement>('input[name="roomCode"]');
    roomCodeInput?.addEventListener('input', () => {
      const val = roomCodeInput.value.trim().toUpperCase();
      this.joinCode = val;
      if (val.length === 6) {
        void this.loadRoomPreview(val);
      }
    });

    const joinForm = this.root.querySelector<HTMLFormElement>('#join-form');
    joinForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(joinForm);
      const roomCode = String(fd.get('roomCode') ?? '').trim().toUpperCase();
      const name = String(fd.get('playerName') ?? '').trim() || 'Yolcu';
      this.joinCode = roomCode;
      this.playerName = name;
      if (!roomCode) {
        this.setError('Lütfen geçerli bir oda kodu gir.');
        return;
      }
      this.errorMessage = '';
      this.callbacks.onJoinRoom(roomCode, name, this.preferredJoinSeat);
    });
  }

  private syncInputValues(): void {
    const nameInput = this.root.querySelector<HTMLInputElement>('input[name="playerName"]');
    if (nameInput && nameInput.value) {
      this.playerName = nameInput.value;
    }
    const codeInput = this.root.querySelector<HTMLInputElement>('input[name="roomCode"]');
    if (codeInput) {
      this.joinCode = codeInput.value.toUpperCase();
    }
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

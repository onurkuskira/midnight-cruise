import type { EventBus } from '../core/EventBus.ts';
import {
  AVATAR_COLORS,
  createInitialCockpitState,
  createInitialMusicState,
  createInitialVehicleTelemetry,
  getDriverSeat,
} from '../shared/constants.ts';
import type {
  ClientMessage,
  CockpitState,
  InteractionAction,
  RoomConfig,
  RoomState,
  SeatId,
  ServerMessage,
  SpotifyTrackMeta,
  VehicleTelemetry,
} from '../shared/types.ts';

function resolveDefaultWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
}

/**
 * Hem Tek Kişilik (yerel) hem Çok Kişilik (WebSocket) oturumları
 * aynı API üzerinden soyutlayan ağ katmanı.
 */
export class NetworkManager {
  private readonly bus: EventBus;
  private readonly wsUrl: string;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private lastJoinCredentials: { roomCode: string; playerName: string; preferredSeat?: SeatId } | null = null;
  private intentionalClose = false;
  private clockOffsetMs = 0;

  public localPlayerId: string | null = null;
  public state: RoomState | null = null;

  constructor(bus: EventBus, wsUrl = resolveDefaultWsUrl()) {
    this.bus = bus;
    this.wsUrl = wsUrl;
  }

  get isSolo(): boolean {
    return this.state?.config.mode === 'solo';
  }

  get isDriver(): boolean {
    if (!this.state || !this.localPlayerId) return false;
    const driverSeat = getDriverSeat(this.state.config.steeringSide);
    return (
      this.state.driverId === this.localPlayerId &&
      this.localSeat === driverSeat
    );
  }

  get localSeat(): SeatId | null {
    if (!this.state || !this.localPlayerId) return null;
    return this.state.players[this.localPlayerId]?.seat ?? null;
  }

  getInviteLink(): string | null {
    if (!this.state || this.isSolo) return null;
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('room', this.state.roomCode);
    return url.toString();
  }

  /**
   * Tüm oyuncuların aynı saniyede aynı deterministik trafik pozisyonlarını hesaplaması için
   * sunucu saat ofsetiyle düzeltilmiş ortak oturum süresi (saniye).
   */
  getServerNowMs(): number {
    return this.isSolo ? Date.now() : Date.now() + this.clockOffsetMs;
  }

  getServerElapsedSec(): number {
    if (!this.state) return 0;
    return Math.max(0, (this.getServerNowMs() - this.state.startedAt) / 1000);
  }

  respondDriverTransfer(requesterId: string, accept: boolean): void {
    if (!this.state || this.isSolo) return;
    this.send({ type: 'respond_driver_transfer', requesterId, accept });
  }

  /**
   * Mevcut odadan veya solo oturumdan temiz şekilde ayrılıp lobiye dönmek için bağlantıyı kapatır.
   */
  leaveSession(): void {
    this.clearReconnect();
    this.lastJoinCredentials = null;
    if (this.socket) {
      this.intentionalClose = true;
      try {
        this.socket.close();
      } catch {
        // yoksay
      }
      this.socket = null;
    }
    this.localPlayerId = null;
    this.state = null;
    this.clockOffsetMs = 0;

    // Adres çubuğundaki ?room= parametresini temizle
    try {
      const cleanUrl = new URL(window.location.href);
      if (cleanUrl.searchParams.has('room')) {
        cleanUrl.searchParams.delete('room');
        window.history.replaceState(null, '', cleanUrl.toString());
      }
    } catch {
      // yoksay
    }
  }

  startSession(config: RoomConfig): void {
    this.clearReconnect();
    this.lastJoinCredentials = null;
    if (config.mode === 'solo') {
      this.startSoloSession(config);
      return;
    }
    this.connectAndSend({ type: 'create_room', config });
  }

  joinSession(roomCode: string, playerName: string, preferredSeat?: SeatId): void {
    this.clearReconnect();
    const cleanCode = roomCode.trim().toUpperCase();
    this.lastJoinCredentials = { roomCode: cleanCode, playerName, preferredSeat };
    this.connectAndSend({ type: 'join_room', roomCode: cleanCode, playerName, preferredSeat });
  }

  sendVehicleUpdate(telemetry: VehicleTelemetry): void {
    if (!this.state) return;
    this.state.vehicle = telemetry;
    if (this.isSolo) return;
    this.send({ type: 'vehicle_update', telemetry });
  }

  sendPoseUpdate(headYaw: number, headPitch: number, handX: number, handY: number): void {
    if (!this.state || !this.localPlayerId) return;
    const player = this.state.players[this.localPlayerId];
    if (player) {
      player.headYaw = headYaw;
      player.headPitch = headPitch;
      player.handX = handX;
      player.handY = handY;
    }
    if (this.isSolo) return;
    this.send({ type: 'pose_update', headYaw, headPitch, handX, handY });
  }

  sendInteraction(action: InteractionAction): void {
    if (!this.state) return;
    if (this.isSolo) {
      this.applyCockpitActionLocally(this.state.cockpit, action);
      this.bus.emit('network:cockpit', { cockpit: { ...this.state.cockpit } });
      return;
    }
    // Optimistic update: Çok oyunculuda camdan sarkma (R/F) ve kendi camı (X) anında tepki verir;
    // sunucu cevabı gelince yetkili durumla sessizce eşitlenir (sıfır tuş gecikmesi!)
    if (
      (action.type === 'toggle_lean_out' && action.playerId === this.localPlayerId) ||
      (action.type === 'toggle_window' && action.seat === this.localSeat)
    ) {
      this.applyCockpitActionLocally(this.state.cockpit, action);
      this.bus.emit('network:cockpit', { cockpit: { ...this.state.cockpit } });
    }
    this.send({ type: 'interaction', action });
  }

  requestSeatChange(targetSeat: SeatId): void {
    if (!this.state || !this.localPlayerId) return;
    if (this.isSolo) {
      const player = this.state.players[this.localPlayerId];
      if (!player) return;
      player.seat = targetSeat;
      const driverSeat = getDriverSeat(this.state.config.steeringSide);
      // Sadece direksiyon koltuğundaki oyuncu sürücü olabilir; yan/arka koltuğa geçince sürücü yetkisi düşer
      this.state.driverId = targetSeat === driverSeat ? this.localPlayerId : '';
      this.bus.emit('network:state', { state: this.state });
      return;
    }
    this.send({ type: 'request_seat_change', targetSeat });
  }

  setNightHour(nightHour: number): void {
    if (!this.state) return;
    const normalized = ((nightHour % 24) + 24) % 24;
    if (this.isSolo) {
      this.state.nightHour = normalized;
      this.bus.emit('network:nightHour', { nightHour: normalized });
      return;
    }
    this.send({ type: 'set_night_hour', nightHour: normalized });
  }

  playMusicTrack(track: SpotifyTrackMeta): void {
    if (!this.state) return;
    if (this.isSolo) {
      const now = Date.now();
      this.state.music = {
        ...this.state.music,
        current: track,
        isPlaying: true,
        positionMs: 0,
        updatedAtServerMs: now,
      };
      this.bus.emit('network:music', { music: this.state.music });
      return;
    }
    this.send({ type: 'music_play_track', track });
  }

  queueMusicTrack(track: SpotifyTrackMeta): void {
    if (!this.state) return;
    if (this.isSolo) {
      const now = Date.now();
      const m = this.state.music;
      if (!m.current) {
        m.current = track;
        m.isPlaying = true;
        m.positionMs = 0;
        m.updatedAtServerMs = now;
      } else if (m.queue.length < 30) {
        m.queue = [...m.queue, track];
      }
      this.bus.emit('network:music', { music: { ...m } });
      return;
    }
    this.send({ type: 'music_queue_add', track });
  }

  toggleMusicPause(): void {
    if (!this.state) return;
    if (this.isSolo) {
      const m = this.state.music;
      if (!m.current) return;
      const now = Date.now();
      if (m.isPlaying) {
        m.positionMs = Math.min(m.current.durationMs, m.positionMs + Math.max(0, now - m.updatedAtServerMs));
        m.isPlaying = false;
      } else {
        if (m.positionMs >= m.current.durationMs - 500) m.positionMs = 0;
        m.isPlaying = true;
      }
      m.updatedAtServerMs = now;
      this.bus.emit('network:music', { music: { ...m } });
      return;
    }
    this.send({ type: 'music_toggle_pause' });
  }

  nextMusicTrack(): void {
    if (!this.state) return;
    if (this.isSolo) {
      const m = this.state.music;
      const now = Date.now();
      const next = m.queue.shift() ?? null;
      if (next) {
        m.current = next;
        m.isPlaying = true;
        m.positionMs = 0;
        m.updatedAtServerMs = now;
      } else if (m.current) {
        m.isPlaying = false;
        m.positionMs = 0;
        m.updatedAtServerMs = now;
      }
      this.bus.emit('network:music', { music: { ...m } });
      return;
    }
    this.send({ type: 'music_next' });
  }

  seekMusic(positionMs: number): void {
    if (!this.state) return;
    if (this.isSolo) {
      const m = this.state.music;
      if (!m.current) return;
      m.positionMs = Math.max(0, Math.min(m.current.durationMs, Math.round(positionMs)));
      m.updatedAtServerMs = Date.now();
      this.bus.emit('network:music', { music: { ...m } });
      return;
    }
    this.send({ type: 'music_seek', positionMs });
  }

  getCarplayLockedByOtherName(): string | null {
    const m = this.state?.music;
    if (!m?.carplayEditorId || !this.localPlayerId) return null;
    if (m.carplayEditorId === this.localPlayerId) return null;
    if (!this.state?.players[m.carplayEditorId]) return null;
    return m.carplayEditorName || 'Başka bir oyuncu';
  }

  setCarplayLock(open: boolean): void {
    if (!this.state || !this.localPlayerId) return;
    if (this.isSolo) {
      const m = this.state.music;
      m.carplayEditorId = open ? this.localPlayerId : null;
      m.carplayEditorName = open ? (this.state.players[this.localPlayerId]?.name || 'Sürücü') : null;
      this.bus.emit('network:music', { music: { ...m } });
      return;
    }
    this.send({ type: 'music_carplay_lock', open });
  }

  private startSoloSession(config: RoomConfig): void {
    const playerId = 'solo-driver';
    const driverSeat = getDriverSeat(config.steeringSide);

    const now = Date.now();
    const state: RoomState = {
      roomCode: 'SOLO',
      config,
      driverId: playerId,
      players: {
        [playerId]: {
          id: playerId,
          name: config.playerName,
          seat: driverSeat,
          isHost: true,
          avatarColor: AVATAR_COLORS[0],
          headYaw: 0,
          headPitch: 0,
          handX: 0,
          handY: 0,
        },
      },
      cockpit: createInitialCockpitState(),
      vehicle: createInitialVehicleTelemetry(),
      music: createInitialMusicState(),
      nightHour: 21.5,
      startedAt: now,
      trafficSeed: ((Math.floor(Math.random() * 0x7fffffff) ^ (now & 0x7fffffff)) >>> 0) || 19680421,
    };

    this.clockOffsetMs = 0;
    this.localPlayerId = playerId;
    this.state = state;
    this.bus.emit('network:joined', { playerId, state });
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private connectAndSend(firstMessage: ClientMessage): void {
    this.clearReconnect();
    if (this.socket) {
      this.intentionalClose = true;
      this.socket.close();
      this.socket = null;
    }

    this.intentionalClose = false;
    const ws = new WebSocket(this.wsUrl);
    this.socket = ws;

    ws.addEventListener('open', () => {
      this.send(firstMessage);
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        this.handleServerMessage(msg);
      } catch {
        // Geçersiz mesajı yoksay
      }
    });

    ws.addEventListener('close', () => {
      if (this.intentionalClose || !this.state || this.isSolo) return;
      const roomCode = this.state.roomCode;
      const me = this.localPlayerId ? this.state.players[this.localPlayerId] : null;
      const playerName = me?.name ?? this.lastJoinCredentials?.playerName ?? 'Yolcu';
      const preferredSeat = me?.seat ?? this.lastJoinCredentials?.preferredSeat;
      if (!roomCode || roomCode === 'SOLO') return;

      // Bağlantı geçici koparsa 2 saniye sonra aynı odaya ve koltuğa otomatik yeniden bağlan
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        this.connectAndSend({ type: 'join_room', roomCode, playerName, preferredSeat });
      }, 2000);
    });

    ws.addEventListener('error', () => {
      if (!this.state) {
        this.bus.emit('network:error', {
          message:
            'Çok oyunculu sunucuya bağlanılamadı. Sunucunun açık olduğundan emin ol veya Tek Kişilik modu dene.',
        });
      }
    });
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'room_joined':
        if (typeof msg.serverNow === 'number') {
          this.clockOffsetMs = msg.serverNow - Date.now();
        }
        this.localPlayerId = msg.playerId;
        this.state = msg.state;
        this.bus.emit('network:joined', { playerId: msg.playerId, state: msg.state });
        break;
      case 'room_state':
        this.state = msg.state;
        this.bus.emit('network:state', { state: msg.state });
        break;
      case 'player_joined':
        if (this.state) {
          this.state.players[msg.player.id] = msg.player;
          this.bus.emit('network:state', { state: this.state });
        }
        break;
      case 'player_left':
        if (this.state) {
          delete this.state.players[msg.playerId];
          this.bus.emit('network:state', { state: this.state });
        }
        break;
      case 'vehicle_update':
        if (this.state) {
          this.state.vehicle = msg.telemetry;
          this.bus.emit('network:vehicle', { telemetry: msg.telemetry });
        }
        break;
      case 'cockpit_update':
        if (this.state) {
          this.state.cockpit = msg.cockpit;
          this.bus.emit('network:cockpit', { cockpit: msg.cockpit });
        }
        break;
      case 'music_update':
        if (typeof msg.serverNow === 'number') {
          const sampleOffset = msg.serverNow - Date.now();
          this.clockOffsetMs = this.clockOffsetMs * 0.7 + sampleOffset * 0.3;
        }
        if (this.state) {
          this.state.music = msg.music;
          this.bus.emit('network:music', { music: msg.music });
        }
        break;
      case 'pose_update':
        if (this.state && this.state.players[msg.playerId]) {
          const p = this.state.players[msg.playerId];
          p.headYaw = msg.headYaw;
          p.headPitch = msg.headPitch;
          p.handX = msg.handX;
          p.handY = msg.handY;
          this.bus.emit('network:pose', msg);
        }
        break;
      case 'night_hour_update':
        if (typeof msg.serverNow === 'number') {
          // Yumuşak saat ofset düzeltmesi (ani trafik sıçramasını önler)
          const sampleOffset = msg.serverNow - Date.now();
          this.clockOffsetMs = this.clockOffsetMs * 0.7 + sampleOffset * 0.3;
        }
        if (this.state) {
          this.state.nightHour = msg.nightHour;
          this.bus.emit('network:nightHour', { nightHour: msg.nightHour });
        }
        break;
      case 'driver_transfer_request':
        this.bus.emit('network:driverTransferRequest', {
          requesterId: msg.requesterId,
          requesterName: msg.requesterName,
        });
        break;
      case 'seat_notice':
        this.bus.emit('network:seatNotice', { message: msg.message });
        break;
      case 'error':
        this.bus.emit('network:error', { message: msg.message });
        break;
    }
  }

  private send(message: ClientMessage): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private applyCockpitActionLocally(cockpit: CockpitState, action: InteractionAction): void {
    switch (action.type) {
      case 'cycle_headlights':
        cockpit.headlights =
          cockpit.headlights === 'off'
            ? 'low'
            : cockpit.headlights === 'low'
              ? 'high'
              : 'off';
        break;
      case 'flash_highbeam':
        cockpit.flashing = action.active;
        break;
      case 'toggle_wipers':
        cockpit.wipersOn = !cockpit.wipersOn;
        break;
      case 'adjust_mirror':
        cockpit.mirrorAngleX = action.angleX;
        cockpit.mirrorAngleY = action.angleY;
        break;
      case 'toggle_sunglasses': {
        if (!cockpit.sunglassesWearing) cockpit.sunglassesWearing = {};
        const next = !cockpit.sunglassesWearing[action.playerId];
        cockpit.sunglassesWearing[action.playerId] = next;
        cockpit.sunglassesWearerId = next ? action.playerId : null;
        break;
      }
      case 'toggle_window': {
        const nextOpen = !cockpit.windowsOpen[action.seat];
        cockpit.windowsOpen[action.seat] = nextOpen;
        if (!nextOpen && this.localPlayerId && this.localSeat === action.seat) {
          cockpit.leaningOut[this.localPlayerId] = false;
        }
        break;
      }
      case 'toggle_lean_out': {
        const nextLean = !cockpit.leaningOut[action.playerId];
        cockpit.leaningOut[action.playerId] = nextLean;
        if (nextLean && this.localSeat && this.localSeat !== 'rear-center') {
          cockpit.windowsOpen[this.localSeat] = true;
        }
        break;
      }
      case 'toggle_grab_handle':
        cockpit.holdingHandle[action.playerId] = !cockpit.holdingHandle[action.playerId];
        break;
    }
  }
}

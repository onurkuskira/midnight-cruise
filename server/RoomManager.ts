import type { WebSocket } from 'ws';
import {
  AVATAR_COLORS,
  SEAT_ORDER,
  createInitialCockpitState,
  createInitialMusicState,
  createInitialVehicleTelemetry,
  getDriverSeat,
} from '../src/shared/constants.ts';
import type {
  CockpitState,
  InteractionAction,
  PlayerState,
  RoomConfig,
  RoomPreviewInfo,
  RoomState,
  SeatId,
  ServerMessage,
  SpotifyTrackMeta,
  VehicleTelemetry,
} from '../src/shared/types.ts';

interface PendingDriverTransfer {
  requesterId: string;
  requesterName: string;
  expiresAt: number;
}

interface RoomEntry {
  state: RoomState;
  sockets: Map<string, WebSocket>;
  lastClockTickMs: number;
  pendingDriverTransfer: PendingDriverTransfer | null;
  carplayLockAtMs: number;
}

const HOURS_PER_SECOND = 1 / 48; // 1 oyun saati ≈ 48 saniye (tam 24 saat ≈ 19 dk)
const DRIVER_TRANSFER_TTL_MS = 15000;
const CARPLAY_LOCK_TTL_MS = 90000;
const MAX_ROOMS = 50;
const MAX_QUEUE_LENGTH = 30;

export class RoomManager {
  private readonly rooms = new Map<string, RoomEntry>();
  private readonly socketToSession = new Map<WebSocket, { roomCode: string; playerId: string }>();

  constructor() {
    // Tüm aktif odalarda gece-gündüz saatini sunucu otoritesinde senkron ilerlet (her 8 sn yayınla)
    setInterval(() => {
      const now = Date.now();
      for (const room of this.rooms.values()) {
        const dtSec = Math.max(0, (now - room.lastClockTickMs) / 1000);
        room.lastClockTickMs = now;
        room.state.nightHour = (room.state.nightHour + dtSec * HOURS_PER_SECOND) % 24;
        this.broadcast(room, {
          type: 'night_hour_update',
          nightHour: room.state.nightHour,
          serverNow: now,
        });
      }
    }, 8000).unref();

    // Spotify kuyruğunda parça bitince tüm arabayı sunucu otoritesinde sıradaki parçaya geçir
    setInterval(() => {
      const now = Date.now();
      for (const room of this.rooms.values()) {
        const m = room.state.music;
        if (!m.isPlaying || !m.current) continue;
        const elapsed = m.positionMs + Math.max(0, now - m.updatedAtServerMs);
        if (elapsed >= m.current.durationMs + 700) {
          this.advanceRoomMusic(room, now);
        }
      }
    }, 2000).unref();
  }

  getRoomPreview(roomCode: string): RoomPreviewInfo | null {
    const normalized = roomCode.trim().toUpperCase();
    const room = this.rooms.get(normalized);
    if (!room) return null;
    const players = Object.values(room.state.players);
    const driver = room.state.players[room.state.driverId] ?? players[0];
    return {
      roomCode: room.state.roomCode,
      driverName: driver?.name ?? 'Sürücü',
      steeringSide: room.state.config.steeringSide,
      playerCount: players.length,
      maxPlayers: SEAT_ORDER.length,
      occupiedSeats: players.map((p) => p.seat),
      players: players.map((p) => ({ name: p.name, seat: p.seat, avatarColor: p.avatarColor })),
    };
  }

  getStats(): { activeRooms: number; activePlayers: number } {
    let activePlayers = 0;
    for (const r of this.rooms.values()) {
      activePlayers += r.sockets.size;
    }
    return { activeRooms: this.rooms.size, activePlayers };
  }

  createRoom(socket: WebSocket, config: RoomConfig): void {
    if (this.rooms.size >= MAX_ROOMS) {
      this.send(socket, {
        type: 'error',
        message: `Sunucu şu an maksimum aktif oda kapasitesine (${MAX_ROOMS}) ulaştı. Lütfen biraz sonra tekrar dene.`,
      });
      return;
    }

    const roomCode = this.generateRoomCode();
    const playerId = this.generatePlayerId();
    const driverSeat = getDriverSeat(config.steeringSide);

    const hostPlayer: PlayerState = {
      id: playerId,
      name: (config.playerName || 'Sürücü').slice(0, 20),
      seat: driverSeat,
      isHost: true,
      avatarColor: AVATAR_COLORS[0],
      headYaw: 0,
      headPitch: 0,
      handX: 0,
      handY: 0,
    };

    const now = Date.now();
    const trafficSeed = ((Math.floor(Math.random() * 0x7fffffff) ^ (now & 0x7fffffff)) >>> 0) || 19680421;
    const state: RoomState = {
      roomCode,
      config: { ...config, mode: 'multiplayer', roomCode },
      players: { [playerId]: hostPlayer },
      driverId: playerId,
      cockpit: createInitialCockpitState(),
      vehicle: createInitialVehicleTelemetry(),
      music: createInitialMusicState(),
      nightHour: 21.5,
      startedAt: now,
      trafficSeed,
    };

    const sockets = new Map<string, WebSocket>([[playerId, socket]]);
    this.rooms.set(roomCode, {
      state,
      sockets,
      lastClockTickMs: now,
      pendingDriverTransfer: null,
      carplayLockAtMs: 0,
    });
    this.socketToSession.set(socket, { roomCode, playerId });

    this.send(socket, { type: 'room_joined', playerId, state, serverNow: now });
    console.log(`[RoomManager] Oda oluşturuldu: ${roomCode} (Sürücü: ${hostPlayer.name})`);
  }

  joinRoom(socket: WebSocket, roomCode: string, playerName: string, preferredSeat?: SeatId): void {
    const normalized = roomCode.trim().toUpperCase();
    const room = this.rooms.get(normalized);
    if (!room) {
      this.send(socket, { type: 'error', message: `Oda bulunamadı: ${normalized}` });
      return;
    }

    // Güncel sunucu saatini katılımdan hemen önce ilerlet
    const now = Date.now();
    const dtSec = Math.max(0, (now - room.lastClockTickMs) / 1000);
    room.lastClockTickMs = now;
    room.state.nightHour = (room.state.nightHour + dtSec * HOURS_PER_SECOND) % 24;

    const occupiedSeats = new Set(Object.values(room.state.players).map((p) => p.seat));
    const driverSeat = getDriverSeat(room.state.config.steeringSide);

    // Tercih edilen koltuk boşsa ve direksiyon değilse (veya direksiyon da boşsa) doğrudan oraya yerleştir
    let assignedSeat: SeatId | undefined;
    if (
      preferredSeat &&
      SEAT_ORDER.includes(preferredSeat) &&
      !occupiedSeats.has(preferredSeat)
    ) {
      assignedSeat = preferredSeat;
    } else {
      // Önce boş yolcu koltuklarını tercih et
      assignedSeat =
        SEAT_ORDER.find((seat) => seat !== driverSeat && !occupiedSeats.has(seat)) ??
        SEAT_ORDER.find((seat) => !occupiedSeats.has(seat));
    }

    if (!assignedSeat) {
      this.send(socket, { type: 'error', message: 'Araç dolu (maksimum 5 kişi).' });
      return;
    }

    const playerId = this.generatePlayerId();
    const usedColors = new Set(Object.values(room.state.players).map((p) => p.avatarColor));
    const color =
      AVATAR_COLORS.find((c) => !usedColors.has(c)) ??
      AVATAR_COLORS[Object.keys(room.state.players).length % AVATAR_COLORS.length];

    const player: PlayerState = {
      id: playerId,
      name: (playerName || 'Yolcu').slice(0, 20),
      seat: assignedSeat,
      isHost: false,
      avatarColor: color,
      headYaw: 0,
      headPitch: 0,
      handX: 0,
      handY: 0,
    };

    room.state.players[playerId] = player;
    if (assignedSeat === driverSeat && !room.state.driverId) {
      room.state.driverId = playerId;
    }
    room.sockets.set(playerId, socket);
    this.socketToSession.set(socket, { roomCode: normalized, playerId });

    this.send(socket, { type: 'room_joined', playerId, state: room.state, serverNow: now });
    this.broadcast(room, { type: 'player_joined', player }, playerId);
    console.log(`[RoomManager] ${player.name} odaya katıldı: ${normalized} (${assignedSeat})`);
  }

  handleVehicleUpdate(socket: WebSocket, telemetry: VehicleTelemetry): void {
    const ctx = this.getContext(socket);
    if (!ctx || ctx.room.state.driverId !== ctx.playerId) return;
    ctx.room.state.vehicle = telemetry;
    this.broadcast(ctx.room, { type: 'vehicle_update', telemetry }, ctx.playerId);
  }

  handlePoseUpdate(
    socket: WebSocket,
    headYaw: number,
    headPitch: number,
    handX: number,
    handY: number,
  ): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const player = ctx.room.state.players[ctx.playerId];
    if (!player) return;
    player.headYaw = headYaw;
    player.headPitch = headPitch;
    player.handX = handX;
    player.handY = handY;
    this.broadcast(
      ctx.room,
      { type: 'pose_update', playerId: ctx.playerId, headYaw, headPitch, handX, handY },
      ctx.playerId,
    );
  }

  handleInteraction(socket: WebSocket, action: InteractionAction): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const { room, playerId } = ctx;
    const player = room.state.players[playerId];
    if (!player) return;
    const isDriver = room.state.driverId === playerId;

    // Yolcular aracın hiçbir özelliğini (far, silecek, ayna, selektör) etkinleştiremez!
    // Yalnızca kendi camını açıp kapatabilir, gözlüğünü takıp çıkarabilir ve camdan sarkabilir.
    if (!isDriver) {
      if (action.type === 'toggle_window') {
        if (action.seat !== player.seat) return;
      } else if (action.type === 'toggle_sunglasses' || action.type === 'toggle_lean_out') {
        if (action.playerId !== playerId) return;
      } else {
        return;
      }
    }

    this.applyCockpitAction(room.state.cockpit, room.state.players, action, player.seat);
    this.broadcast(room, { type: 'cockpit_update', cockpit: room.state.cockpit });
  }

  handleSeatChange(socket: WebSocket, targetSeat: SeatId): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const { room, playerId } = ctx;
    const requester = room.state.players[playerId];
    if (!requester || requester.seat === targetSeat) return;

    const driverSeat = getDriverSeat(room.state.config.steeringSide);
    const currentOccupant = Object.values(room.state.players).find((p) => p.seat === targetSeat);

    // 1. Hedef koltuk DOLUYSA:
    if (currentOccupant && currentOccupant.id !== playerId) {
      // Sürücü koltuğu doluysa doğrudan gasp edilemez — mevcut sürücüden onay istenir!
      if (targetSeat === driverSeat && room.state.driverId === currentOccupant.id) {
        const now = Date.now();
        if (
          room.pendingDriverTransfer &&
          room.pendingDriverTransfer.expiresAt > now &&
          room.pendingDriverTransfer.requesterId === playerId
        ) {
          this.send(socket, {
            type: 'seat_notice',
            message: 'Direksiyon devir isteğin zaten sürücüye iletildi, onay bekleniyor.',
          });
          return;
        }

        const driverSocket = room.sockets.get(currentOccupant.id);
        if (!driverSocket) return;

        room.pendingDriverTransfer = {
          requesterId: playerId,
          requesterName: requester.name,
          expiresAt: now + DRIVER_TRANSFER_TTL_MS,
        };
        this.send(driverSocket, {
          type: 'driver_transfer_request',
          requesterId: playerId,
          requesterName: requester.name,
        });
        this.send(socket, {
          type: 'seat_notice',
          message: `${currentOccupant.name} (sürücü) onaylarsa direksiyona geçeceksin.`,
        });
        return;
      }

      // Başka bir yolcunun dolu koltuğuna zorla oturulamaz
      this.send(socket, {
        type: 'seat_notice',
        message: 'Bu koltuk şu an dolu. Boş bir koltuk seçebilirsin.',
      });
      return;
    }

    // 2. Hedef koltuk BOŞSA doğrudan geç (boş direksiyon koltuğuna geçiş serbesttir)
    requester.seat = targetSeat;
    room.state.cockpit.leaningOut[playerId] = false;

    const newDriver = Object.values(room.state.players).find((p) => p.seat === driverSeat);
    room.state.driverId = newDriver ? newDriver.id : '';
    if (room.state.driverId !== room.pendingDriverTransfer?.requesterId) {
      room.pendingDriverTransfer = null;
    }

    this.broadcast(room, { type: 'room_state', state: room.state });
  }

  handleDriverTransferResponse(socket: WebSocket, requesterId: string, accept: boolean): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const { room, playerId } = ctx;

    // Yalnızca mevcut sürücü onay/red verebilir
    if (room.state.driverId !== playerId) return;
    const pending = room.pendingDriverTransfer;
    if (!pending || pending.requesterId !== requesterId) return;

    room.pendingDriverTransfer = null;
    const driver = room.state.players[playerId];
    const requester = room.state.players[requesterId];
    const requesterSocket = room.sockets.get(requesterId);
    if (!driver || !requester) return;

    if (!accept) {
      if (requesterSocket) {
        this.send(requesterSocket, {
          type: 'seat_notice',
          message: `${driver.name} direksiyon devir talebini reddetti.`,
        });
      }
      return;
    }

    // Sürücü onayladı -> güvenli koltuk takası
    const driverSeat = getDriverSeat(room.state.config.steeringSide);
    const requesterPrevSeat = requester.seat;
    requester.seat = driverSeat;
    driver.seat = requesterPrevSeat;
    room.state.driverId = requester.id;
    room.state.cockpit.leaningOut[driver.id] = false;
    room.state.cockpit.leaningOut[requester.id] = false;

    this.broadcast(room, { type: 'room_state', state: room.state });
    if (requesterSocket) {
      this.send(requesterSocket, {
        type: 'seat_notice',
        message: 'Direksiyonu devraldın! İyi sürüşler.',
      });
    }
  }

  handleNightHourChange(socket: WebSocket, nightHour: number): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const normalized = ((nightHour % 24) + 24) % 24;
    ctx.room.state.nightHour = normalized;
    ctx.room.lastClockTickMs = Date.now();
    this.broadcast(ctx.room, {
      type: 'night_hour_update',
      nightHour: normalized,
      serverNow: ctx.room.lastClockTickMs,
    });
  }

  handleMusicPlayTrack(socket: WebSocket, rawTrack: SpotifyTrackMeta): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const player = ctx.room.state.players[ctx.playerId];
    const track = this.sanitizeTrack(rawTrack, player?.name || 'Yolcu');
    if (!track) return;

    const now = Date.now();
    const m = ctx.room.state.music;
    m.current = track;
    m.isPlaying = true;
    m.positionMs = 0;
    m.updatedAtServerMs = now;
    this.broadcast(ctx.room, { type: 'music_update', music: m, serverNow: now });
  }

  handleMusicQueueAdd(socket: WebSocket, rawTrack: SpotifyTrackMeta): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const player = ctx.room.state.players[ctx.playerId];
    const track = this.sanitizeTrack(rawTrack, player?.name || 'Yolcu');
    if (!track) return;

    const now = Date.now();
    const m = ctx.room.state.music;
    if (!m.current) {
      m.current = track;
      m.isPlaying = true;
      m.positionMs = 0;
      m.updatedAtServerMs = now;
    } else if (m.queue.length < MAX_QUEUE_LENGTH) {
      m.queue.push(track);
    }
    this.broadcast(ctx.room, { type: 'music_update', music: m, serverNow: now });
  }

  handleMusicTogglePause(socket: WebSocket): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const m = ctx.room.state.music;
    if (!m.current) return;

    const now = Date.now();
    if (m.isPlaying) {
      const elapsed = m.positionMs + Math.max(0, now - m.updatedAtServerMs);
      m.positionMs = Math.min(m.current.durationMs, elapsed);
      m.isPlaying = false;
      m.updatedAtServerMs = now;
    } else {
      if (m.positionMs >= m.current.durationMs - 500) {
        m.positionMs = 0;
      }
      m.isPlaying = true;
      m.updatedAtServerMs = now;
    }
    this.broadcast(ctx.room, { type: 'music_update', music: m, serverNow: now });
  }

  handleMusicNext(socket: WebSocket): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    this.advanceRoomMusic(ctx.room, Date.now());
  }

  handleMusicSeek(socket: WebSocket, positionMs: number): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const m = ctx.room.state.music;
    if (!m.current || !Number.isFinite(positionMs)) return;

    const now = Date.now();
    m.positionMs = Math.max(0, Math.min(m.current.durationMs, Math.round(positionMs)));
    m.updatedAtServerMs = now;
    this.broadcast(ctx.room, { type: 'music_update', music: m, serverNow: now });
  }

  handleCarplayLock(socket: WebSocket, open: boolean): void {
    const ctx = this.getContext(socket);
    if (!ctx) return;
    const { room, playerId } = ctx;
    const player = room.state.players[playerId];
    if (!player) return;

    const now = Date.now();
    const m = room.state.music;

    if (!open) {
      if (m.carplayEditorId === playerId) {
        m.carplayEditorId = null;
        m.carplayEditorName = null;
        room.carplayLockAtMs = 0;
        this.broadcast(room, { type: 'music_update', music: m, serverNow: now });
      }
      return;
    }

    // Başkası aktif olarak CarPlay ekranını kullanıyorsa (ve 90 sn zaman aşımına uğramadıysa) engelle
    const lockExpired = room.carplayLockAtMs > 0 && now - room.carplayLockAtMs > CARPLAY_LOCK_TTL_MS;
    const holderStillInRoom = Boolean(m.carplayEditorId && room.state.players[m.carplayEditorId]);
    if (m.carplayEditorId && m.carplayEditorId !== playerId && holderStillInRoom && !lockExpired) {
      this.send(socket, {
        type: 'seat_notice',
        message: `${m.carplayEditorName || 'Başka bir oyuncu'} şu an CarPlay ekranını kullanıyor. Kapatınca açabilirsin.`,
      });
      this.send(socket, { type: 'music_update', music: m, serverNow: now });
      return;
    }

    m.carplayEditorId = playerId;
    m.carplayEditorName = player.name;
    room.carplayLockAtMs = now;
    this.broadcast(room, { type: 'music_update', music: m, serverNow: now });
  }

  private advanceRoomMusic(room: RoomEntry, now: number): void {
    const m = room.state.music;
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
    this.broadcast(room, { type: 'music_update', music: m, serverNow: now });
  }

  private sanitizeTrack(raw: SpotifyTrackMeta, fallbackAddedBy: string): SpotifyTrackMeta | null {
    if (!raw || typeof raw.uri !== 'string' || !raw.uri.startsWith('spotify:track:')) {
      return null;
    }
    const uri = raw.uri.trim().slice(0, 64);
    const title = String(raw.title || '').trim().slice(0, 80);
    if (!title) return null;
    const artist = String(raw.artist || 'Bilinmeyen Sanatçı').trim().slice(0, 80);
    const albumArtUrl =
      typeof raw.albumArtUrl === 'string' && raw.albumArtUrl.startsWith('https://')
        ? raw.albumArtUrl.slice(0, 300)
        : '';
    const durationMs = Math.max(
      1000,
      Math.min(3600_000, Number(raw.durationMs) || 180_000),
    );
    const addedBy = String(raw.addedBy || fallbackAddedBy).trim().slice(0, 20) || fallbackAddedBy;
    return { uri, title, artist, albumArtUrl, durationMs, addedBy };
  }

  handleDisconnect(socket: WebSocket): void {
    const session = this.socketToSession.get(socket);
    if (!session) return;
    this.socketToSession.delete(socket);

    const room = this.rooms.get(session.roomCode);
    if (!room) return;

    room.sockets.delete(session.playerId);
    delete room.state.players[session.playerId];

    const remainingPlayers = Object.values(room.state.players);
    if (remainingPlayers.length === 0) {
      this.rooms.delete(session.roomCode);
      console.log(`[RoomManager] Boş oda kapatıldı: ${session.roomCode}`);
      return;
    }

    if (
      room.pendingDriverTransfer &&
      (room.pendingDriverTransfer.requesterId === session.playerId ||
        room.state.driverId === session.playerId)
    ) {
      room.pendingDriverTransfer = null;
    }

    // CarPlay kilidini tutan oyuncu ayrıldıysa kilidi anında serbest bırak
    if (room.state.music.carplayEditorId === session.playerId) {
      room.state.music.carplayEditorId = null;
      room.state.music.carplayEditorName = null;
      room.carplayLockAtMs = 0;
      this.broadcast(room, { type: 'music_update', music: room.state.music, serverNow: Date.now() });
    }

    // Sürücü ayrıldıysa ilk kalan oyuncuyu direksiyona al
    if (room.state.driverId === session.playerId) {
      const nextDriver = remainingPlayers[0];
      nextDriver.seat = getDriverSeat(room.state.config.steeringSide);
      nextDriver.isHost = true;
      room.state.driverId = nextDriver.id;
      this.broadcast(room, { type: 'room_state', state: room.state });
    } else {
      this.broadcast(room, { type: 'player_left', playerId: session.playerId });
    }
  }

  private getContext(socket: WebSocket): { room: RoomEntry; playerId: string } | null {
    const session = this.socketToSession.get(socket);
    if (!session) return null;
    const room = this.rooms.get(session.roomCode);
    if (!room) return null;
    return { room, playerId: session.playerId };
  }

  private applyCockpitAction(
    cockpit: CockpitState,
    players: Record<string, PlayerState>,
    action: InteractionAction,
    actorSeat?: SeatId,
  ): void {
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
        // Cam kapatılırsa YALNIZCA o koltukta (action.seat) oturan oyuncunun sarkmasını kapat
        if (!nextOpen) {
          for (const p of Object.values(players)) {
            if (p.seat === action.seat) {
              cockpit.leaningOut[p.id] = false;
            }
          }
        }
        break;
      }
      case 'toggle_lean_out': {
        const nextLean = !cockpit.leaningOut[action.playerId];
        cockpit.leaningOut[action.playerId] = nextLean;
        // Camdan sarkarken cam kapalıysa otomatik indir
        if (nextLean && actorSeat && actorSeat !== 'rear-center') {
          cockpit.windowsOpen[actorSeat] = true;
        }
        break;
      }
      case 'toggle_grab_handle':
        cockpit.holdingHandle[action.playerId] = !cockpit.holdingHandle[action.playerId];
        break;
    }
  }

  private send(socket: WebSocket, msg: ServerMessage): void {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(msg));
    }
  }

  private broadcast(room: RoomEntry, msg: ServerMessage, excludePlayerId?: string): void {
    const payload = JSON.stringify(msg);
    for (const [playerId, ws] of room.sockets.entries()) {
      if (playerId !== excludePlayerId && ws.readyState === 1) {
        ws.send(payload);
      }
    }
  }

  private generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join(
        '',
      );
    } while (this.rooms.has(code));
    return code;
  }

  private generatePlayerId(): string {
    return `p_${Math.random().toString(36).slice(2, 10)}`;
  }
}

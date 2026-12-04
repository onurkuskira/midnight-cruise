export type GameMode = 'solo' | 'multiplayer';
export type SteeringSide = 'left' | 'right';
export type SpeedProfile = 'unlimited' | 'fast' | 'normal' | 'chill';
export type TransmissionMode = 'manual' | 'automatic';
export type StartZone = 'city' | 'scenic';
export type DurationOption = 0 | 15 | 30 | 60; // 0 = sınırsız

export type SeatId =
  | 'front-left'
  | 'front-right'
  | 'rear-left'
  | 'rear-center'
  | 'rear-right';

export type HeadlightMode = 'off' | 'low' | 'high';

export interface RoomConfig {
  mode: GameMode;
  durationMinutes: DurationOption;
  carColor: string;
  speedProfile: SpeedProfile;
  steeringSide: SteeringSide;
  transmission: TransmissionMode;
  startZone?: StartZone;
  playerName: string;
  roomCode?: string;
}

export interface PlayerState {
  id: string;
  name: string;
  seat: SeatId;
  isHost: boolean;
  avatarColor: string;
  headYaw: number;
  headPitch: number;
  handX: number;
  handY: number;
}

export interface CockpitState {
  headlights: HeadlightMode;
  flashing: boolean;
  wipersOn: boolean;
  mirrorAngleX: number;
  mirrorAngleY: number;
  sunglassesWearerId: string | null;
  sunglassesWearing: Record<string, boolean>;
  windowsOpen: Record<SeatId, boolean>;
  leaningOut: Record<string, boolean>;
  holdingHandle: Record<string, boolean>;
}

export interface VehicleTelemetry {
  worldX: number;
  worldY: number;
  worldZ: number;
  worldYaw: number; // Gerçek 3D dünya yönelim açısı (Three.js rotation.y)
  slopePitch: number; // Yol eğimine bağlı gerçek yokuş açısı
  roadS: number; // Yol spline'ı boyunca toplam ilerleme (metre)
  speedKmh: number;
  steeringAngle: number; // -1 (sol) .. +1 (sağ)
  headingAngle: number; // Yol yönüne göre bağıl açı (radyan)
  bodyRoll: number; // Viraj yatması
  bodyPitch: number; // Gaz / fren ağırlık transferi
  rpmNorm: number; // 0..1 motor devri
  gear: number; // 0 = N (Boş), 1..5 ileri vites
  transmission: TransmissionMode;
  cruiseControl: boolean; // Oto-sürüş / Hız sabitleyici (slowroads tarzı)
  lateralX: number; // Yol merkezine göre şerit ofseti (+sağ / -sol)
  distanceKm: number;
  stoppedAtRestStop: boolean;
  trafficTimeSec: number; // Sürücünün trafik fazı zamanı (yolcu telemetrisiyle aynı lerp'te akar)
}

export interface RestStopState {
  approaching: boolean;
  active: boolean;
  distanceMeters: number;
  stopName: string;
}

export interface SpotifyTrackMeta {
  uri: string;
  title: string;
  artist: string;
  albumArtUrl: string;
  durationMs: number;
  addedBy: string;
}

export interface RoomMusicState {
  current: SpotifyTrackMeta | null;
  queue: SpotifyTrackMeta[];
  isPlaying: boolean;
  positionMs: number;
  updatedAtServerMs: number;
  carplayEditorId: string | null;
  carplayEditorName: string | null;
}

export interface RoomState {
  roomCode: string;
  config: RoomConfig;
  players: Record<string, PlayerState>;
  driverId: string;
  cockpit: CockpitState;
  vehicle: VehicleTelemetry;
  music: RoomMusicState;
  nightHour: number; // 0..24 arası saat (varsayılan 21.5)
  startedAt: number;
  trafficSeed: number; // Tüm oyuncularda deterministik trafik için ortak sunucu seed'i
}

export type InteractionAction =
  | { type: 'cycle_headlights' }
  | { type: 'flash_highbeam'; active: boolean }
  | { type: 'toggle_wipers' }
  | { type: 'adjust_mirror'; angleX: number; angleY: number }
  | { type: 'toggle_sunglasses'; playerId: string }
  | { type: 'toggle_window'; seat: SeatId }
  | { type: 'toggle_lean_out'; playerId: string }
  | { type: 'toggle_grab_handle'; playerId: string };

export interface RoomPreviewInfo {
  roomCode: string;
  driverName: string;
  steeringSide: SteeringSide;
  playerCount: number;
  maxPlayers: number;
  occupiedSeats: SeatId[];
  players: Array<{ name: string; seat: SeatId; avatarColor: string }>;
}

export type ClientMessage =
  | { type: 'create_room'; config: RoomConfig }
  | { type: 'join_room'; roomCode: string; playerName: string; preferredSeat?: SeatId }
  | { type: 'vehicle_update'; telemetry: VehicleTelemetry }
  | { type: 'pose_update'; headYaw: number; headPitch: number; handX: number; handY: number }
  | { type: 'interaction'; action: InteractionAction }
  | { type: 'request_seat_change'; targetSeat: SeatId }
  | { type: 'respond_driver_transfer'; requesterId: string; accept: boolean }
  | { type: 'set_night_hour'; nightHour: number }
  | { type: 'rest_stop_toggle'; active: boolean }
  | { type: 'music_play_track'; track: SpotifyTrackMeta }
  | { type: 'music_queue_add'; track: SpotifyTrackMeta }
  | { type: 'music_toggle_pause' }
  | { type: 'music_next' }
  | { type: 'music_seek'; positionMs: number }
  | { type: 'music_carplay_lock'; open: boolean };

export type ServerMessage =
  | { type: 'room_joined'; playerId: string; state: RoomState; serverNow?: number }
  | { type: 'room_state'; state: RoomState }
  | { type: 'player_joined'; player: PlayerState }
  | { type: 'player_left'; playerId: string }
  | { type: 'vehicle_update'; telemetry: VehicleTelemetry }
  | { type: 'pose_update'; playerId: string; headYaw: number; headPitch: number; handX: number; handY: number }
  | { type: 'cockpit_update'; cockpit: CockpitState }
  | { type: 'music_update'; music: RoomMusicState; serverNow?: number }
  | { type: 'night_hour_update'; nightHour: number; serverNow?: number }
  | { type: 'driver_transfer_request'; requesterId: string; requesterName: string }
  | { type: 'seat_notice'; message: string }
  | { type: 'error'; message: string };

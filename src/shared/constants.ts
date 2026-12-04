import type {
  CockpitState,
  RoomMusicState,
  SeatId,
  SpeedProfile,
  SteeringSide,
  VehicleTelemetry,
} from './types.ts';

export interface CarColorPreset {
  id: string;
  label: string;
  finish: string;
  hex: string;
}

export const CAR_COLORS: CarColorPreset[] = [
  { id: 'satin-black', label: 'Satin Siyah', finish: 'Satin Obsidian Black', hex: '#14171e' },
  { id: 'racing-green', label: 'Yarış Yeşili', finish: 'Gloss Racing Green', hex: '#112d24' },
  { id: 'champagne', label: 'Metalik Şampanya', finish: 'Metallic Champagne', hex: '#9c8b73' },
  { id: 'anthracite', label: 'Mat Antrasit', finish: 'Matte Anthracite', hex: '#2e333d' },
  { id: 'midnight-navy', label: 'Gece Mavisi', finish: 'Midnight Navy', hex: '#162540' },
  { id: 'burgundy', label: 'Koyu Bordo', finish: 'Deep Bordeaux', hex: '#4a1522' },
];

export const SPEED_PROFILES: Record<
  SpeedProfile,
  { label: string; shortLabel: string; maxKmh: number; accel: number; description: string }
> = {
  unlimited: {
    label: 'Sınırsız',
    shortLabel: 'Sınırsız',
    maxKmh: 190,
    accel: 34,
    description: 'Serbest gece otoyolu temposu',
  },
  fast: {
    label: '120 km/h',
    shortLabel: '120 km/h',
    maxKmh: 120,
    accel: 26,
    description: 'Akıcı otoyol seyri',
  },
  normal: {
    label: '100 km/h',
    shortLabel: '100 km/h',
    maxKmh: 100,
    accel: 22,
    description: 'Rahat sahil & çevre yolu',
  },
  chill: {
    label: '80 km/h',
    shortLabel: '80 km/h',
    maxKmh: 80,
    accel: 18,
    description: 'Sakin şehir içi sohbet temposu',
  },
};

export const DURATION_OPTIONS = [
  { value: 0 as const, label: 'Sınırsız' },
  { value: 15 as const, label: '15 dk' },
  { value: 30 as const, label: '30 dk' },
  { value: 60 as const, label: '60 dk' },
];

export const SEAT_ORDER: SeatId[] = [
  'front-left',
  'front-right',
  'rear-left',
  'rear-right',
  'rear-center',
];

export const SEAT_LABELS: Record<SeatId, string> = {
  'front-left': 'Ön Sol',
  'front-right': 'Ön Sağ',
  'rear-left': 'Arka Sol',
  'rear-center': 'Arka Orta',
  'rear-right': 'Arka Sağ',
};

/**
 * Kokpit içi 3D koltuk göz (kamera) konumları (metre).
 * -Z aracın ileri yönüdür.
 */
export const SEAT_EYE_POSITIONS: Record<SeatId, { x: number; y: number; z: number }> = {
  'front-left': { x: -0.52, y: 1.24, z: 0.24 },
  'front-right': { x: 0.54, y: 1.24, z: 0.24 },
  'rear-left': { x: -0.5, y: 1.29, z: 0.96 },
  'rear-center': { x: 0.0, y: 1.29, z: 0.98 },
  'rear-right': { x: 0.5, y: 1.29, z: 0.96 },
};

export const AVATAR_COLORS = ['#d4c3a3', '#60a5fa', '#f472b6', '#34d399', '#a78bfa'];

export const REST_STOP_NAMES = [
  'Gece Işığı Dinlenme Tesisi',
  'Ayaz Petrol & Kahve',
  'Kuzey Yıldızı Mola Noktası',
  'Sahil Köprü Benzinliği',
  'Körfez Yolu Seyir Cebi',
];

export function getDriverSeat(steeringSide: SteeringSide): SeatId {
  return steeringSide === 'left' ? 'front-left' : 'front-right';
}

export function isRearSeat(seat: SeatId): boolean {
  return seat === 'rear-left' || seat === 'rear-center' || seat === 'rear-right';
}

export function createInitialCockpitState(): CockpitState {
  return {
    headlights: 'low',
    flashing: false,
    wipersOn: false,
    mirrorAngleX: 0,
    mirrorAngleY: 0,
    sunglassesWearerId: null,
    sunglassesWearing: {},
    windowsOpen: {
      'front-left': false,
      'front-right': false,
      'rear-left': false,
      'rear-center': false,
      'rear-right': false,
    },
    leaningOut: {},
    holdingHandle: {},
  };
}

export function createInitialVehicleTelemetry(): VehicleTelemetry {
  return {
    worldX: 2.2,
    worldY: 0,
    worldZ: -12,
    worldYaw: 0,
    slopePitch: 0,
    roadS: 12,
    speedKmh: 0,
    steeringAngle: 0,
    headingAngle: 0,
    bodyRoll: 0,
    bodyPitch: 0,
    rpmNorm: 0.14,
    gear: 1,
    transmission: 'manual',
    cruiseControl: false,
    lateralX: 2.2,
    distanceKm: 0,
    stoppedAtRestStop: false,
    trafficTimeSec: 0,
  };
}

export function createInitialMusicState(): RoomMusicState {
  return {
    current: null,
    queue: [],
    isPlaying: false,
    positionMs: 0,
    updatedAtServerMs: Date.now(),
    carplayEditorId: null,
    carplayEditorName: null,
  };
}

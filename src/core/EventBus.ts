import type {
  CockpitState,
  InteractionAction,
  RestStopState,
  RoomConfig,
  RoomMusicState,
  RoomState,
  SeatId,
  VehicleTelemetry,
} from '../shared/types.ts';

export interface AppEvents {
  'lobby:start': { config: RoomConfig };
  'lobby:join': { roomCode: string; playerName: string; preferredSeat?: SeatId };
  'lobby:previewColor': { hex: string };
  'audio:volume': { volume: number };
  'network:joined': { playerId: string; state: RoomState };
  'network:state': { state: RoomState };
  'network:vehicle': { telemetry: VehicleTelemetry };
  'network:cockpit': { cockpit: CockpitState };
  'network:music': { music: RoomMusicState };
  'network:pose': {
    playerId: string;
    headYaw: number;
    headPitch: number;
    handX: number;
    handY: number;
  };
  'network:nightHour': { nightHour: number };
  'network:driverTransferRequest': { requesterId: string; requesterName: string };
  'network:seatNotice': { message: string };
  'network:error': { message: string };
  'interaction:action': { action: InteractionAction };
  'reststop:status': { status: RestStopState };
  'reststop:openPanel': void;
  'reststop:closePanel': void;
  'reststop:changeSeat': { targetSeat: SeatId };
  'reststop:changeNightHour': { nightHour: number };
}

type Listener<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof AppEvents, Set<Listener<unknown>>>();

  on<K extends keyof AppEvents>(event: K, listener: Listener<AppEvents[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as Listener<unknown>);
    return () => {
      set?.delete(listener as Listener<unknown>);
    };
  }

  emit<K extends keyof AppEvents>(
    event: K,
    ...args: AppEvents[K] extends void ? [] : [AppEvents[K]]
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    const payload = args[0];
    for (const listener of set) {
      listener(payload);
    }
  }
}

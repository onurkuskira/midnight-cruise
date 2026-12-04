import type { EventBus } from '../core/EventBus.ts';
import type { RoomConfig, SeatId } from '../shared/types.ts';
import { LobbyUI } from './LobbyUI.ts';

/**
 * Giriş ekranı, davet linki (?room=XXXX) algılama, canlı araç rengi önizlemesi
 * ve oda kurulum akışını yönetir.
 */
export class LobbyManager {
  private readonly ui: LobbyUI;

  constructor(root: HTMLElement, bus: EventBus, initialVolume = 0.75) {
    const params = new URLSearchParams(window.location.search);
    const inviteRoomCode = params.get('room') ?? undefined;

    this.ui = new LobbyUI(
      root,
      {
        onStartGame: (config: RoomConfig) => {
          bus.emit('lobby:start', { config });
        },
        onJoinRoom: (roomCode: string, playerName: string, preferredSeat?: SeatId) => {
          bus.emit('lobby:join', { roomCode, playerName, preferredSeat });
        },
        onPreviewColorChange: (hex: string) => {
          bus.emit('lobby:previewColor', { hex });
        },
        onVolumeChange: (volume: number) => {
          bus.emit('audio:volume', { volume });
        },
      },
      inviteRoomCode,
      initialVolume,
    );

    bus.on('network:joined', () => {
      this.ui.hide();
    });

    bus.on('network:error', ({ message }) => {
      this.ui.show();
      this.ui.setError(message);
    });
  }

  show(): void {
    this.ui.show();
  }
}

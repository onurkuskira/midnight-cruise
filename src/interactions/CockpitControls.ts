import type { EventBus } from '../core/EventBus.ts';
import type { NetworkManager } from '../network/NetworkManager.ts';
import type { CockpitState } from '../shared/types.ts';

export interface CockpitControlsCallbacks {
  onShiftUp: () => void;
  onShiftDown: () => void;
  onSetGear: (gear: number) => void;
  onNextTrack: () => void;
  onToggleCruise: () => void;
  onToggleRain: () => void;
  onToggleMute: () => void;
  onToggleHudVisibility: () => void;
  onSunglassesToggleVisual?: (wearing: boolean) => void;
}

/**
 * Tüm araç ve kabin etkileşimlerini sade klavye kısayollarıyla yönetir:
 * - Sürücü: WASD, Shift/Z (0-5) Vites, C Cruise, L Far, F Selektör, K Silecek, P Parça, ,/. Ayna, G Gözlük, X Cam, R Camdan Sark
 * - Yolcular: YALNIZCA X (kendi camı), G (güneş gözlüğü), R / F (camdan sarkma)
 */
export class CockpitControls {
  private readonly bus: EventBus;
  private readonly network: NetworkManager;
  private readonly callbacks: CockpitControlsCallbacks;
  private readonly sunglassesOverlay: HTMLElement | null;

  private mirrorX = 0;
  private mirrorY = 0;
  private lastLocalWearing = false;

  constructor(bus: EventBus, network: NetworkManager, callbacks: CockpitControlsCallbacks) {
    this.bus = bus;
    this.network = network;
    this.callbacks = callbacks;
    this.sunglassesOverlay = document.getElementById('sunglasses-overlay');

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  setSunglassesOverlayVisible(wearing: boolean): void {
    if (this.sunglassesOverlay) {
      this.sunglassesOverlay.classList.toggle('active', wearing);
    }
  }

  applyCockpitVisuals(cockpit: CockpitState): void {
    this.mirrorX = cockpit.mirrorAngleX;
    this.mirrorY = cockpit.mirrorAngleY;

    const pid = this.network.localPlayerId;
    const wearing = Boolean(
      pid && (cockpit.sunglassesWearing?.[pid] || cockpit.sunglassesWearerId === pid),
    );
    if (wearing !== this.lastLocalWearing) {
      this.lastLocalWearing = wearing;
      if (this.callbacks.onSunglassesToggleVisual) {
        this.callbacks.onSunglassesToggleVisual(wearing);
      } else {
        this.setSunglassesOverlayVisible(wearing);
      }
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.network.state || !this.network.localPlayerId) return;
    if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
      return;
    }

    const playerId = this.network.localPlayerId;
    const seat = this.network.localSeat;
    const isDriver = this.network.isDriver;

    switch (e.code) {
      case 'ShiftLeft':
      case 'ShiftRight':
      case 'PageUp':
        if (!e.repeat && isDriver) {
          this.callbacks.onShiftUp();
        }
        break;
      case 'KeyZ':
      case 'PageDown':
        if (!e.repeat && isDriver) {
          this.callbacks.onShiftDown();
        }
        break;
      case 'Digit0':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(0);
        break;
      case 'Digit1':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(1);
        break;
      case 'Digit2':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(2);
        break;
      case 'Digit3':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(3);
        break;
      case 'Digit4':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(4);
        break;
      case 'Digit5':
        if (!e.repeat && isDriver) this.callbacks.onSetGear(5);
        break;
      case 'KeyP':
        if (!e.repeat && isDriver) this.callbacks.onNextTrack();
        break;
      case 'KeyL':
        if (!e.repeat && isDriver) {
          this.bus.emit('interaction:action', { action: { type: 'cycle_headlights' } });
        }
        break;
      case 'KeyF':
        if (!e.repeat) {
          if (isDriver) {
            this.bus.emit('interaction:action', {
              action: { type: 'flash_highbeam', active: true },
            });
          } else if (seat && seat !== 'rear-center') {
            // Yolcular için F tuşu da kolay camdan sarkma kısayolu olarak çalışır
            this.bus.emit('interaction:action', {
              action: { type: 'toggle_lean_out', playerId },
            });
          }
        }
        break;
      case 'KeyK':
        if (!e.repeat && isDriver) {
          this.bus.emit('interaction:action', { action: { type: 'toggle_wipers' } });
        }
        break;
      case 'KeyG':
        if (!e.repeat) {
          this.bus.emit('interaction:action', {
            action: { type: 'toggle_sunglasses', playerId },
          });
        }
        break;
      case 'KeyX':
        if (!e.repeat && seat && seat !== 'rear-center') {
          this.bus.emit('interaction:action', {
            action: { type: 'toggle_window', seat },
          });
        }
        break;
      case 'KeyR':
        if (!e.repeat && seat && seat !== 'rear-center') {
          this.bus.emit('interaction:action', {
            action: { type: 'toggle_lean_out', playerId },
          });
        }
        break;
      case 'Comma':
      case 'BracketLeft':
        if (!isDriver) break;
        this.mirrorX = Math.max(-0.42, this.mirrorX - 0.06);
        this.bus.emit('interaction:action', {
          action: { type: 'adjust_mirror', angleX: this.mirrorX, angleY: this.mirrorY },
        });
        break;
      case 'Period':
      case 'BracketRight':
        if (!isDriver) break;
        this.mirrorX = Math.min(0.42, this.mirrorX + 0.06);
        this.bus.emit('interaction:action', {
          action: { type: 'adjust_mirror', angleX: this.mirrorX, angleY: this.mirrorY },
        });
        break;
      case 'KeyC':
        if (!e.repeat && this.network.isDriver) {
          this.callbacks.onToggleCruise();
        }
        break;
      case 'KeyV':
        if (!e.repeat) this.callbacks.onToggleRain();
        break;
      case 'KeyN':
        if (!e.repeat) this.callbacks.onToggleMute();
        break;
      case 'KeyH':
        if (!e.repeat) this.callbacks.onToggleHudVisibility();
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.network.state) return;
    if (e.code === 'KeyF' && this.network.isDriver) {
      this.bus.emit('interaction:action', {
        action: { type: 'flash_highbeam', active: false },
      });
    }
  };
}

import type { EventBus } from '../core/EventBus.ts';
import { REST_STOP_NAMES } from '../shared/constants.ts';
import type { RestStopState } from '../shared/types.ts';
import type { WorldBuilder } from './WorldBuilder.ts';

/**
 * Dinlenme tesisi / mola noktalarını WorldBuilder'ın gerçek 3D dünya parçalarıyla
 * senkronize yönetir. İstasyonlar 400+ metre öteden sisin içinden doğal olarak belirir;
 * asla yolun ortasında aniden spawn olmaz.
 */
export class RestStopManager {
  private readonly bus: EventBus;
  private readonly world: WorldBuilder;

  private stopIndex = 0;
  private lastDismissedS = -999;

  public state: RestStopState = {
    approaching: false,
    active: false,
    distanceMeters: 0,
    stopName: REST_STOP_NAMES[0],
  };

  constructor(world: WorldBuilder, bus: EventBus) {
    this.world = world;
    this.bus = bus;
  }

  /**
   * Mola cebinin sağ bariyerinin açık olup olmadığını döndürür (aracı cebe çekebilmek için).
   */
  isBayOpenRight(currentS: number): boolean {
    const bay = this.world.getNearestUpcomingRestStop(currentS);
    if (!bay) return false;
    const delta = bay.s - currentS;
    return delta > -32 && delta < 38;
  }

  /**
   * Test için 280 m ileride (sisin ötesinde) doğal bir mola cebi planlar.
   */
  summonRestStopNow(currentS: number): void {
    if (this.state.active) return;
    const name = REST_STOP_NAMES[this.stopIndex % REST_STOP_NAMES.length];
    this.stopIndex += 1;
    this.world.scheduleRestStopAhead(currentS, name);
  }

  enterRestStop(): void {
    if (!this.state.approaching || this.state.active) return;
    this.state.active = true;
    this.emitStatus();
    this.bus.emit('reststop:openPanel');
  }

  leaveRestStop(currentS: number): void {
    if (!this.state.active) return;
    this.lastDismissedS = currentS;
    this.state.active = false;
    this.state.approaching = false;
    this.emitStatus();
    this.bus.emit('reststop:closePanel');
  }

  update(currentS: number, speedKmh: number): void {
    if (this.state.active) return;

    const bay = this.world.getNearestUpcomingRestStop(currentS);
    if (!bay || Math.abs(bay.s - this.lastDismissedS) < 50) {
      if (this.state.approaching) {
        this.state.approaching = false;
        this.emitStatus();
      }
      return;
    }

    const dist = bay.s - currentS;
    // 320 m kala nazik bilgi göster
    if (dist <= 320 && dist >= -24) {
      this.state = {
        approaching: true,
        active: false,
        distanceMeters: Math.max(0, dist),
        stopName: bay.name,
      };
      this.emitStatus();

      // Mola cebi hizasında araç durdurulursa mola panelini aç
      if (dist <= 20 && dist >= -18 && speedKmh < 3.5) {
        this.enterRestStop();
      }
    } else if (this.state.approaching) {
      this.state.approaching = false;
      this.emitStatus();
    }
  }

  private emitStatus(): void {
    this.bus.emit('reststop:status', { status: { ...this.state } });
  }
}

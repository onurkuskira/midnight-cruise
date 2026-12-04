import type { VehicleTelemetry } from '../shared/types.ts';
import type { NetworkManager } from './NetworkManager.ts';

/**
 * Araç telemetrisi ve kafa/el hareketlerinin ağ üzerinden düşük gecikmeli
 * ve belirli aralıklarla (throttle) senkronizasyonunu yönetir.
 */
export class SyncController {
  private readonly network: NetworkManager;
  private vehicleTimer = 0;
  private poseTimer = 0;

  private readonly vehicleSendInterval = 1 / 20; // 20 Hz
  private readonly poseSendInterval = 1 / 15; // 15 Hz

  constructor(network: NetworkManager) {
    this.network = network;
  }

  updateDriverTelemetry(dt: number, telemetry: VehicleTelemetry): void {
    if (!this.network.isDriver) return;
    this.vehicleTimer += dt;
    if (this.vehicleTimer >= this.vehicleSendInterval) {
      this.vehicleTimer = 0;
      this.network.sendVehicleUpdate(telemetry);
    }
  }

  updateLocalPose(
    dt: number,
    headYaw: number,
    headPitch: number,
    handX: number,
    handY: number,
  ): void {
    if (!this.network.state || this.network.isSolo) return;
    this.poseTimer += dt;
    if (this.poseTimer >= this.poseSendInterval) {
      this.poseTimer = 0;
      this.network.sendPoseUpdate(headYaw, headPitch, handX, handY);
    }
  }
}

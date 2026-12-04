import * as THREE from 'three';
import { SPEED_PROFILES, createInitialVehicleTelemetry } from '../shared/constants.ts';
import type { SpeedProfile, TransmissionMode, VehicleTelemetry } from '../shared/types.ts';
import type { RoadSpline } from '../world/RoadSpline.ts';
import { HIGHWAY_WIDTH } from '../world/WorldBuilder.ts';

// 5 ileri uzun yol cruiser vites oranları (N = 0, 1..5 sakin tork ve düşük devir uzun yol seyri)
const GEAR_MAX_KMH = [0, 42, 74, 110, 150, 195];
const GEAR_MIN_KMH = [0, 0, 12, 28, 48, 70];
const GEAR_TORQUE_MULT = [0, 1.18, 0.96, 0.78, 0.62, 0.48];
const AUTO_THRESHOLDS_KMH = [0, 26, 54, 86, 122, 220];

const WHEELBASE_METERS = 2.75;
const SUSPENSION_CLEARANCE = 0.08;

/**
 * Gerçek 3D dünya uzayı (Ackermann / bisiklet modeli) sürüş fiziği + 5+N sakin Manuel/Otomatik şanzıman:
 * - Manuel modda (varsayılan) 1-2-3-4-5 + N vitesleri Shift/Z veya 0-5 tuşlarıyla değiştirilir.
 * - Üst viteslerde devir (RPM) düşer ve motor sesi sakinleşir; alt vitesler yumuşak tork sağlar.
 * - Çok noktalı aks + burun yükseklik örneklemesi ile asfaltın altına dalma engellenir.
 */
export class VehicleController {
  public telemetry: VehicleTelemetry = createInitialVehicleTelemetry();

  private speedProfile: SpeedProfile = 'normal';
  private transmission: TransmissionMode = 'manual';
  private readonly keys = new Set<string>();
  private remoteTarget: VehicleTelemetry | null = null;
  private lastRemoteTimeMs = 0;
  private controlsLocked = false;

  private cruiseTargetKmh = 78;
  private steerInputSmoothed = 0;
  private shiftFlashTimer = 0;
  private lastGear = 1;
  private neutralRev = 0.13;

  private readonly posVec = new THREE.Vector3();
  private readonly probeVec = new THREE.Vector3();
  private onShiftFeedback?: () => void;

  constructor() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  setOnShiftFeedback(cb: () => void): void {
    this.onShiftFeedback = cb;
  }

  configure(
    speedProfile: SpeedProfile,
    spline?: RoadSpline,
    transmission: TransmissionMode = 'manual',
    startS = 16,
  ): void {
    this.speedProfile = speedProfile;
    this.transmission = transmission;
    this.telemetry = createInitialVehicleTelemetry();
    this.telemetry.transmission = transmission;
    this.telemetry.gear = transmission === 'manual' ? 1 : 0;
    this.lastGear = this.telemetry.gear;
    this.steerInputSmoothed = 0;
    this.neutralRev = 0.13;

    if (spline) {
      const start = spline.sampleAt(startS);
      const startPos = start.position.clone().addScaledVector(start.right, 2.2);
      this.telemetry.worldX = startPos.x;
      this.telemetry.worldY = startPos.y + SUSPENSION_CLEARANCE;
      this.telemetry.worldZ = startPos.z;
      this.telemetry.worldYaw = start.yaw;
      this.telemetry.slopePitch = start.slopePitch;
      this.telemetry.roadS = start.s;
      this.telemetry.lateralX = 2.2;
    }
  }

  shiftUp(): boolean {
    if (this.controlsLocked || this.transmission !== 'manual') return false;
    if (this.telemetry.gear >= 5) return false;
    this.telemetry.gear += 1;
    this.shiftFlashTimer = 0.18;
    this.onShiftFeedback?.();
    return true;
  }

  shiftDown(): boolean {
    if (this.controlsLocked || this.transmission !== 'manual') return false;
    if (this.telemetry.gear <= 0) return false;
    this.telemetry.gear -= 1;
    this.shiftFlashTimer = 0.14;
    this.onShiftFeedback?.();
    return true;
  }

  setManualGear(gear: number): boolean {
    if (this.controlsLocked || this.transmission !== 'manual') return false;
    const clamped = Math.max(0, Math.min(5, Math.round(gear)));
    if (clamped === this.telemetry.gear) return false;
    this.telemetry.gear = clamped;
    this.shiftFlashTimer = 0.16;
    this.onShiftFeedback?.();
    return true;
  }

  setControlsLocked(locked: boolean): void {
    this.controlsLocked = locked;
    if (locked) {
      this.telemetry.speedKmh = 0;
      this.telemetry.cruiseControl = false;
      this.telemetry.stoppedAtRestStop = true;
      if (this.transmission === 'automatic') {
        this.telemetry.gear = 0;
      }
    } else {
      this.telemetry.stoppedAtRestStop = false;
    }
  }

  toggleCruiseControl(): boolean {
    if (this.controlsLocked) return false;
    if (this.telemetry.cruiseControl) {
      this.telemetry.cruiseControl = false;
      return false;
    }
    const profile = SPEED_PROFILES[this.speedProfile];
    this.cruiseTargetKmh = Math.min(profile.maxKmh, Math.max(60, this.telemetry.speedKmh));
    if (this.transmission === 'manual' && this.telemetry.gear === 0) {
      this.telemetry.gear = this.telemetry.speedKmh > 55 ? 4 : 3;
    }
    this.telemetry.cruiseControl = true;
    return true;
  }

  applyRemoteTelemetry(telemetry: VehicleTelemetry): void {
    this.remoteTarget = telemetry;
    this.lastRemoteTimeMs = performance.now();
  }

  /**
   * Yolcu yoldayken mevcut bir odaya katıldığında aracı 0. km'den sürüklemek yerine
   * doğrudan sürücünün bulunduğu gerçek dünya koordinatına anında oturtur.
   */
  snapToRemoteTelemetry(telemetry: VehicleTelemetry): void {
    this.telemetry = { ...telemetry };
    this.remoteTarget = { ...telemetry };
    this.lastRemoteTimeMs = performance.now();
    this.lastGear = telemetry.gear;
  }

  update(
    dt: number,
    isDriver: boolean,
    spline: RoadSpline,
    restStopBayOpenRight = false,
  ): VehicleTelemetry {
    if (!isDriver) {
      if (this.remoteTarget) {
        // 220 ms'ye kadar yumuşak sönümlemeli dead-reckoning + kare hızından bağımsız üstel yumuşatma
        const rawAgeSec = Math.max(0, (performance.now() - this.lastRemoteTimeMs) / 1000);
        const clampedAge = Math.min(0.22, rawAgeSec);
        // 120 ms sonrasında hız tahmini kademeli sönümlenir -> paket gecikmesinde ani rubberbanding yok!
        const effectiveAge =
          clampedAge <= 0.12 ? clampedAge : 0.12 + (clampedAge - 0.12) * Math.exp(-6 * (clampedAge - 0.12));

        const speedMps = this.remoteTarget.speedKmh / 3.6;
        const predX = this.remoteTarget.worldX - Math.sin(this.remoteTarget.worldYaw) * speedMps * effectiveAge;
        const predZ = this.remoteTarget.worldZ - Math.cos(this.remoteTarget.worldYaw) * speedMps * effectiveAge;
        const predS = this.remoteTarget.roadS + speedMps * effectiveAge;
        const baseTrafficT = Number.isFinite(this.remoteTarget.trafficTimeSec)
          ? this.remoteTarget.trafficTimeSec
          : this.telemetry.trafficTimeSec;
        const predTrafficT = baseTrafficT + effectiveAge;

        const distSq =
          (predX - this.telemetry.worldX) ** 2 + (predZ - this.telemetry.worldZ) ** 2;

        if (distSq > 22 * 22) {
          // Büyük sıçrama / ilk katılım / yeniden bağlanma -> doğrudan oturt
          this.telemetry = {
            ...this.remoteTarget,
            worldX: predX,
            worldZ: predZ,
            roadS: predS,
            trafficTimeSec: predTrafficT,
          };
        } else {
          const lerp = 1 - Math.exp(-10 * dt);
          this.telemetry.worldX += (predX - this.telemetry.worldX) * lerp;
          this.telemetry.worldY += (this.remoteTarget.worldY - this.telemetry.worldY) * lerp;
          this.telemetry.worldZ += (predZ - this.telemetry.worldZ) * lerp;
          this.telemetry.worldYaw = this.lerpAngle(
            this.telemetry.worldYaw,
            this.remoteTarget.worldYaw,
            lerp,
          );
          this.telemetry.slopePitch +=
            (this.remoteTarget.slopePitch - this.telemetry.slopePitch) * lerp;
          this.telemetry.roadS += (predS - this.telemetry.roadS) * lerp;
          this.telemetry.speedKmh += (this.remoteTarget.speedKmh - this.telemetry.speedKmh) * lerp;
          this.telemetry.steeringAngle +=
            (this.remoteTarget.steeringAngle - this.telemetry.steeringAngle) * lerp;
          this.telemetry.headingAngle +=
            (this.remoteTarget.headingAngle - this.telemetry.headingAngle) * lerp;
          this.telemetry.bodyRoll += (this.remoteTarget.bodyRoll - this.telemetry.bodyRoll) * lerp;
          this.telemetry.bodyPitch += (this.remoteTarget.bodyPitch - this.telemetry.bodyPitch) * lerp;
          this.telemetry.rpmNorm += (this.remoteTarget.rpmNorm - this.telemetry.rpmNorm) * lerp;
          // Trafik zamanı da araba konumuyla AYNI üstel yumuşatmadan geçer -> sıfır faz kayması!
          if (Math.abs(predTrafficT - this.telemetry.trafficTimeSec) > 3) {
            this.telemetry.trafficTimeSec = predTrafficT;
          } else {
            this.telemetry.trafficTimeSec += (predTrafficT - this.telemetry.trafficTimeSec) * lerp;
          }
          this.telemetry.gear = this.remoteTarget.gear;
          this.telemetry.transmission = this.remoteTarget.transmission;
          this.telemetry.cruiseControl = this.remoteTarget.cruiseControl;
          this.telemetry.lateralX = this.remoteTarget.lateralX;
          this.telemetry.distanceKm = this.remoteTarget.distanceKm;
          this.telemetry.stoppedAtRestStop = this.remoteTarget.stoppedAtRestStop;
        }

        this.posVec.set(this.telemetry.worldX, this.telemetry.worldY, this.telemetry.worldZ);
        const rProj = spline.projectPoint(this.posVec, this.telemetry.worldYaw, this.telemetry.roadS);
        const minY = rProj.sample.position.y + SUSPENSION_CLEARANCE;
        if (this.telemetry.worldY < minY) this.telemetry.worldY = minY;
      }
      return this.telemetry;
    }

    if (this.controlsLocked) {
      this.telemetry.speedKmh = Math.max(0, this.telemetry.speedKmh - 55 * dt);
      this.telemetry.bodyPitch += (0 - this.telemetry.bodyPitch) * Math.min(1, dt * 6);
      this.telemetry.bodyRoll += (0 - this.telemetry.bodyRoll) * Math.min(1, dt * 6);
      this.telemetry.rpmNorm += (0.14 - this.telemetry.rpmNorm) * Math.min(1, dt * 6);
      return this.telemetry;
    }

    const profile = SPEED_PROFILES[this.speedProfile];
    const throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const brake = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const handbrake = this.keys.has('Space');
    const steerLeft = this.keys.has('KeyA') || this.keys.has('ArrowLeft');
    const steerRight = this.keys.has('KeyD') || this.keys.has('ArrowRight');

    if (brake || handbrake) {
      this.telemetry.cruiseControl = false;
    }

    this.shiftFlashTimer = Math.max(0, this.shiftFlashTimer - dt);

    // 1. Vites Modu (Manuel 1-5+N veya Otomatik)
    let activeGear = this.telemetry.gear;
    if (this.transmission === 'automatic') {
      if (this.telemetry.speedKmh > 0.5 || throttle || this.telemetry.cruiseControl) {
        activeGear = 1;
        for (let g = 1; g <= 5; g++) {
          if (this.telemetry.speedKmh >= AUTO_THRESHOLDS_KMH[g - 1]) activeGear = g;
        }
      } else {
        activeGear = 0;
      }
      if (activeGear > this.lastGear && this.lastGear > 0) this.shiftFlashTimer = 0.18;
      this.lastGear = activeGear;
      this.telemetry.gear = activeGear;
    } else if (this.telemetry.cruiseControl && activeGear > 0) {
      // Cruise açıkken manuel viteste çok düşük/yüksek kalırsa akıcı seyir için yumuşak destek
      if (this.telemetry.speedKmh > GEAR_MAX_KMH[activeGear] * 0.88 && activeGear < 5) {
        activeGear += 1;
        this.telemetry.gear = activeGear;
      }
    }

    // 2. Uzun Yol Cruiser Gaz / Fren / Vites Tork Eğrisi
    const prevSpeed = this.telemetry.speedKmh;
    const gearMax = activeGear > 0 ? Math.min(profile.maxKmh, GEAR_MAX_KMH[activeGear]) : 0;
    const gearMin = activeGear > 0 ? GEAR_MIN_KMH[activeGear] : 0;
    const torqueMult = activeGear > 0 ? GEAR_TORQUE_MULT[activeGear] : 0;

    let accelKmhPerSec = 0;

    if (handbrake) {
      accelKmhPerSec = -62;
    } else if (brake) {
      accelKmhPerSec = -44;
    } else if (activeGear === 0) {
      // N (Boş) vites: gaz verince motor yumuşak devirlenir ama araç serbest süzülür
      const aeroDrag = 0.00038 * this.telemetry.speedKmh * this.telemetry.speedKmh;
      const rollingDrag = this.telemetry.speedKmh > 0.12 ? 1.8 : 0;
      accelKmhPerSec = -(rollingDrag + aeroDrag);
    } else if (throttle) {
      const shiftDip = this.shiftFlashTimer > 0 ? 0.55 : 1.0;
      // Üst viteste çok düşük hızdaysan sakin düşük tork (stop ettirmez, chill sürüş bozulmaz)
      const luggingFactor =
        this.telemetry.speedKmh < gearMin
          ? 0.42 + 0.58 * (this.telemetry.speedKmh / Math.max(1, gearMin))
          : 1.0;
      const topOutFactor =
        this.telemetry.speedKmh >= gearMax
          ? 0
          : Math.max(0.12, 1 - Math.pow(this.telemetry.speedKmh / (gearMax * 1.04), 1.65));
      accelKmhPerSec = profile.accel * torqueMult * luggingFactor * topOutFactor * shiftDip;

      if (this.telemetry.cruiseControl && this.telemetry.speedKmh > this.cruiseTargetKmh) {
        this.cruiseTargetKmh = Math.min(profile.maxKmh, this.telemetry.speedKmh);
      }
    } else if (this.telemetry.cruiseControl) {
      const diff = Math.min(gearMax, this.cruiseTargetKmh) - this.telemetry.speedKmh;
      accelKmhPerSec = Math.max(-12, Math.min(14, diff * 1.25));
    } else {
      // Motor freni: alt viteslerde hafifçe daha hissedilir, 4-5. viteste uzun akıcı süzülme
      const aeroDrag = 0.0004 * this.telemetry.speedKmh * this.telemetry.speedKmh;
      const engineBrake = activeGear <= 2 ? 3.8 : activeGear === 3 ? 2.7 : 1.85;
      accelKmhPerSec = this.telemetry.speedKmh > 0.15 ? -(engineBrake + aeroDrag) : 0;
    }

    // Yokuşun hafif yerçekimi etkisi
    accelKmhPerSec -= Math.sin(this.telemetry.slopePitch) * 9.5;

    // Manuel viteste vites üst limitinin çok üstündeysen yumuşak motor freni
    if (this.transmission === 'manual' && activeGear > 0 && this.telemetry.speedKmh > gearMax + 2) {
      accelKmhPerSec = Math.min(accelKmhPerSec, -14);
    }

    const hardMaxKmh =
      this.transmission === 'manual' && activeGear > 0
        ? Math.min(profile.maxKmh, GEAR_MAX_KMH[activeGear] + 6)
        : profile.maxKmh;

    this.telemetry.speedKmh = Math.max(
      0,
      Math.min(hardMaxKmh, this.telemetry.speedKmh + accelKmhPerSec * dt),
    );
    const actualAccel = (this.telemetry.speedKmh - prevSpeed) / Math.max(dt, 0.001);

    // 3. Gerçekçi Uzun Yol RPM Hesabı (Üst viteste düşük devir ve sakin motor tonu)
    let targetRpm = 0.13;
    if (activeGear === 0) {
      const desiredNeutral = throttle ? 0.56 : 0.13;
      this.neutralRev += (desiredNeutral - this.neutralRev) * Math.min(1, dt * (throttle ? 4.5 : 3.2));
      targetRpm = this.neutralRev;
    } else {
      // Her vitesin hız/devir oranı: 5. viteste 90 km/s'de devir yalnızca ~0.34 (2500 RPM civarı) olur!
      const ratioSpan = GEAR_MAX_KMH[activeGear];
      const baseSpeedRpm = 0.14 + (this.telemetry.speedKmh / Math.max(1, ratioSpan)) * 0.68;
      // Üst viteslerde sakin overdrive hissi
      const overdriveCalm = activeGear === 5 ? 0.84 : activeGear === 4 ? 0.91 : 1.0;
      targetRpm = Math.min(0.92, Math.max(0.14, baseSpeedRpm * overdriveCalm + (throttle ? 0.05 : 0)));
    }
    this.telemetry.rpmNorm += (targetRpm - this.telemetry.rpmNorm) * Math.min(1, dt * 8.5);

    // 4. Gerçek Dünya Uzayı İzdüşümü + Simetrik Ackermann Direksiyon
    this.posVec.set(this.telemetry.worldX, this.telemetry.worldY, this.telemetry.worldZ);
    const projBefore = spline.projectPoint(this.posVec, this.telemetry.worldYaw, this.telemetry.roadS);

    const rawSteer = (steerRight ? 1 : 0) - (steerLeft ? 1 : 0);
    const speedNorm = Math.min(1, this.telemetry.speedKmh / 120);

    let desiredSteer = rawSteer;
    if (rawSteer === 0 && this.telemetry.cruiseControl) {
      const lookAheadSample = spline.sampleAt(projBefore.sample.s + 18 + speedNorm * 18);
      const targetWorld = lookAheadSample.position.clone().addScaledVector(lookAheadSample.right, 2.2);
      const dx = targetWorld.x - this.telemetry.worldX;
      const dz = targetWorld.z - this.telemetry.worldZ;
      const desiredYaw = Math.atan2(-dx, -dz);
      const yawErr = this.wrapAngle(desiredYaw - this.telemetry.worldYaw);
      desiredSteer = Math.max(-0.85, Math.min(0.85, -yawErr * 2.4));
    }

    // Forza Horizon "Normal Steering" / Precision Steer klavye direksiyon modeli:
    // - İlk dokunuş yumuşak ve net (savurma yok), basılı tutunca gecikmeden kararlı döner.
    // - Ters yöne kırmada (counter-steer) 2x hızlı geçiş ile viraj ve trafik manevraları keskin ve zahmetsiz.
    const isCounterSteering =
      desiredSteer !== 0 &&
      Math.abs(this.steerInputSmoothed) > 0.04 &&
      Math.sign(desiredSteer) !== Math.sign(this.steerInputSmoothed);

    const steerRate =
      desiredSteer === 0
        ? 5.8 + speedNorm * 2.2
        : isCounterSteering
          ? 8.2
          : Math.max(3.6, 4.9 - speedNorm * 1.15);

    const steerAlpha = 1 - Math.exp(-steerRate * dt);
    this.steerInputSmoothed += (desiredSteer - this.steerInputSmoothed) * steerAlpha;
    if (desiredSteer === 0 && Math.abs(this.steerInputSmoothed) < 0.002) {
      this.steerInputSmoothed = 0;
    }

    // Dengeli progresif eğri: kısa dokunuşta hassas şerit ayarı, tam basışta güçlü dönüş
    const absS = Math.abs(this.steerInputSmoothed);
    const progressiveSteer =
      Math.sign(this.steerInputSmoothed) * (0.62 * absS + 0.38 * absS * absS);

    const maxWheelRad = 0.31 - speedNorm * 0.155;
    const wheelAngle = progressiveSteer * maxWheelRad;
    this.telemetry.steeringAngle = this.steerInputSmoothed;

    const metersPerSec = this.telemetry.speedKmh / 3.6;
    const yawRate = -(metersPerSec / WHEELBASE_METERS) * Math.tan(wheelAngle);
    this.telemetry.worldYaw = this.wrapAngle(this.telemetry.worldYaw + yawRate * dt);

    const forwardX = -Math.sin(this.telemetry.worldYaw);
    const forwardZ = -Math.cos(this.telemetry.worldYaw);
    this.telemetry.worldX += forwardX * metersPerSec * dt;
    this.telemetry.worldZ += forwardZ * metersPerSec * dt;

    this.posVec.set(this.telemetry.worldX, this.telemetry.worldY, this.telemetry.worldZ);
    const proj = spline.projectPoint(this.posVec, this.telemetry.worldYaw, projBefore.sample.s);

    const minLat = -(HIGHWAY_WIDTH / 2 - 1.15);
    const maxLat = restStopBayOpenRight ? HIGHWAY_WIDTH / 2 + 8.5 : HIGHWAY_WIDTH / 2 - 1.15;

    let clampedLat = proj.lateralOffset;
    if (clampedLat < minLat) {
      clampedLat = minLat;
      if (proj.headingError > 0) {
        this.telemetry.worldYaw = this.lerpAngle(this.telemetry.worldYaw, proj.sample.yaw, Math.min(1, dt * 8));
      }
    } else if (clampedLat > maxLat) {
      clampedLat = maxLat;
      if (proj.headingError < 0) {
        this.telemetry.worldYaw = this.lerpAngle(this.telemetry.worldYaw, proj.sample.yaw, Math.min(1, dt * 8));
      }
    }

    if (clampedLat !== proj.lateralOffset) {
      const snapped = proj.sample.position.clone().addScaledVector(proj.sample.right, clampedLat);
      this.telemetry.worldX = snapped.x;
      this.telemetry.worldZ = snapped.z;
    }

    // 5. Gövde Yatması (Roll) & Gaz/Fren Eğimi (Pitch)
    const lateralAccel = metersPerSec * yawRate;
    const targetRoll = Math.max(-0.042, Math.min(0.042, -lateralAccel * 0.0085));
    const targetPitch = Math.max(-0.024, Math.min(0.022, actualAccel * 0.00052));

    this.telemetry.bodyRoll += (targetRoll - this.telemetry.bodyRoll) * Math.min(1, dt * 6.5);
    this.telemetry.bodyPitch += (targetPitch - this.telemetry.bodyPitch) * Math.min(1, dt * 6.5);

    // 6. Çok Noktalı Yol Yüksekliği & Eğim Senkronizasyonu (Sıfır Ground Clipping)
    const carDirX = -Math.sin(this.telemetry.worldYaw);
    const carDirZ = -Math.cos(this.telemetry.worldYaw);
    const hintS = proj.sample.s;

    const yCenter = proj.sample.position.y;
    const yRear = this.sampleRoadHeightAt(
      spline,
      this.telemetry.worldX - carDirX * 1.35,
      this.telemetry.worldZ - carDirZ * 1.35,
      hintS,
    );
    const yFront = this.sampleRoadHeightAt(
      spline,
      this.telemetry.worldX + carDirX * 1.4,
      this.telemetry.worldZ + carDirZ * 1.4,
      hintS,
    );
    const yNose = this.sampleRoadHeightAt(
      spline,
      this.telemetry.worldX + carDirX * 2.65,
      this.telemetry.worldZ + carDirZ * 2.65,
      hintS,
    );

    const exactSlopePitch = Math.atan2(yFront - yRear, WHEELBASE_METERS);
    this.telemetry.slopePitch += (exactSlopePitch - this.telemetry.slopePitch) * Math.min(1, dt * 24);
    const pitchDiff = exactSlopePitch - this.telemetry.slopePitch;
    if (Math.abs(pitchDiff) > 0.006) {
      this.telemetry.slopePitch = exactSlopePitch - Math.sign(pitchDiff) * 0.006;
    }

    const totalPitch = this.telemetry.slopePitch + this.telemetry.bodyPitch;
    const sinP = Math.sin(totalPitch);
    const requiredSafeY =
      Math.max(
        yCenter,
        yRear + 1.35 * sinP,
        yFront - 1.4 * sinP,
        yNose - 2.65 * sinP,
      ) + SUSPENSION_CLEARANCE;

    this.telemetry.worldY += (requiredSafeY - this.telemetry.worldY) * Math.min(1, dt * 22);
    if (this.telemetry.worldY < requiredSafeY) {
      this.telemetry.worldY = requiredSafeY;
    }

    this.telemetry.roadS = proj.sample.s;
    this.telemetry.lateralX = clampedLat;
    this.telemetry.headingAngle = this.wrapAngle(this.telemetry.worldYaw - proj.sample.yaw);

    this.telemetry.distanceKm += (this.telemetry.speedKmh / 3600) * dt;
    return this.telemetry;
  }

  private sampleRoadHeightAt(spline: RoadSpline, x: number, z: number, hintS: number): number {
    this.probeVec.set(x, 0, z);
    return spline.projectPoint(this.probeVec, this.telemetry.worldYaw, hintS).sample.position.y;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private wrapAngle(a: number): number {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    return a + this.wrapAngle(b - a) * t;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingInInput(e.target)) return;
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }
}

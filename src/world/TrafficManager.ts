import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { VehicleTelemetry } from '../shared/types.ts';
import type { RoadSpline } from './RoadSpline.ts';

type TrafficModelType = 'sedan' | 'suv' | 'coupe' | 'hatch';

interface TrafficModelSpec {
  type: TrafficModelType;
  url: string;
  halfWidth: number;
  halfLength: number;
  wheelRadius: number;
}

const TRAFFIC_MODELS: TrafficModelSpec[] = [
  {
    type: 'sedan',
    url: '/assets/models/traffic_sedan.glb',
    halfWidth: 0.96,
    halfLength: 2.30,
    wheelRadius: 0.34,
  },
  {
    type: 'suv',
    url: '/assets/models/traffic_suv.glb',
    halfWidth: 1.02,
    halfLength: 2.35,
    wheelRadius: 0.39,
  },
  {
    type: 'coupe',
    url: '/assets/models/traffic_coupe.glb',
    halfWidth: 1.00,
    halfLength: 2.25,
    wheelRadius: 0.34,
  },
  {
    type: 'hatch',
    url: '/assets/models/traffic_hatch.glb',
    halfWidth: 0.92,
    halfLength: 2.06,
    wheelRadius: 0.32,
  },
];

interface TrafficLaneSpec {
  offset: number;
  speedKmh: number;
  spacing: number;
  phaseOffset: number;
}

// 3 sabit akışlı otoyol şeridi: aynı şeritteki araçlar sabit aralıklarla akar, asla birbirine çarpmaz
const TRAFFIC_LANES: TrafficLaneSpec[] = [
  { offset: -4.2, speedKmh: 74, spacing: 126, phaseOffset: 38 },
  { offset: 0.0, speedKmh: 60, spacing: 116, phaseOffset: 74 },
  { offset: 4.2, speedKmh: 48, spacing: 110, phaseOffset: 108 },
];

const CAR_PALETTE = [
  0x1b2436, // Gece Laciverti
  0x9ea8b8, // Metalik Gümüş
  0x5c1824, // Koyu Bordo
  0x182e24, // Yarış Yeşili
  0x2e3440, // Antrasit Gri
  0x8a7962, // Şampanya Bronz
  0x14171f, // Obsidyen Siyah
  0x263b5e, // Çelik Mavi
  0xd4d8e0, // İnci Beyazı
];

interface PooledTrafficCar {
  group: THREE.Group;
  bodySlot: THREE.Group;
  paintMaterials: THREE.MeshStandardMaterial[];
  wheelNodes: THREE.Object3D[];
  spec: TrafficModelSpec;
  hasBlenderModel: boolean;
  currentColorHex: number;
}

interface ActiveTrafficVehicle {
  slotKey: string;
  car: PooledTrafficCar;
  s: number;
  laneOffset: number;
  speedKmh: number;
  worldPos: THREE.Vector3;
  yaw: number;
  halfWidth: number;
  halfLength: number;
}

export interface TrafficCollisionResult {
  collided: boolean;
  impactStrength: number;
}

/**
 * 32-bit deterministik hash (Math.random() KULLANILMAZ!):
 * Aynı (seed, laneIdx, slotIdx) üçlüsü her istemcide bit düzeyinde aynı sonucu üretir.
 */
function deterministicHash(seed: number, laneIdx: number, slotIdx: number): number {
  let h = (seed ^ Math.imul(laneIdx + 1, 0x9e3779b1) ^ Math.imul(slotIdx + 0x1337, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * %100 Deterministik, Sunucu Zamanına Bağlı AI Trafik Yöneticisi:
 * - Trafik spawn ve hareketi `Math.random()` yerine `(trafficSeed, serverElapsedSec)` fonksiyonudur.
 * - Odaya 5 dakika geç katılan yolcu ile sürücü aynı saniyede aynı şeritte birebir aynı renk,
 *   model ve tekerlek açısındaki aracı görür ("Hayalet Trafik" sıfırlanır!).
 * - Görünür pencere ([playerS - 65, playerS + 340]) dışındaki araçlar nesne havuzuna döner.
 */
export class TrafficManager {
  public readonly group = new THREE.Group();

  private readonly loader = new GLTFLoader();
  private readonly loadedTemplates = new Map<TrafficModelType, THREE.Group>();
  private readonly pools = new Map<TrafficModelType, PooledTrafficCar[]>();
  private readonly activeBySlot = new Map<string, ActiveTrafficVehicle>();

  private trafficSeed = 19680421;
  private readonly playerHalfWidth = 0.98;
  private readonly playerHalfLength = 2.25;

  // Gece trafiği için hafif, performans dostu paylaşımlı LED far/stop ve asfalt ışık konisi materyalleri
  private readonly trafficHeadlightMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
  private readonly trafficTaillightMat = new THREE.MeshBasicMaterial({ color: 0xff2838 });
  private readonly trafficPlateMat = new THREE.MeshBasicMaterial({ color: 0xdfe6f2 });
  private readonly trafficBeamMat: THREE.MeshBasicMaterial;
  private readonly trafficTailGlowMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, _spline: RoadSpline) {
    this.trafficBeamMat = new THREE.MeshBasicMaterial({
      map: this.createSoftLightPoolTex('rgba(255, 240, 200, 0.34)', 'rgba(255, 224, 170, 0)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.trafficTailGlowMat = new THREE.MeshBasicMaterial({
      map: this.createSoftLightPoolTex('rgba(255, 42, 58, 0.36)', 'rgba(255, 20, 40, 0)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    for (const spec of TRAFFIC_MODELS) {
      this.pools.set(spec.type, []);
    }
    scene.add(this.group);
    void this.preloadBlenderModels();
  }

  private createSoftLightPoolTex(innerColor: string, outerColor: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, innerColor);
    g.addColorStop(0.55, innerColor.replace(/0\.\d+\)/, '0.12)'));
    g.addColorStop(1, outerColor);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Oturum başladığında veya çok oyunculu odaya katılındığında sunucunun ortak seed'ini uygular.
   */
  setSeed(seed: number): void {
    const clean = (seed >>> 0) || 19680421;
    if (this.trafficSeed === clean) return;
    this.trafficSeed = clean;
    this.releaseAllActive();
  }

  private async preloadBlenderModels(): Promise<void> {
    await Promise.all(
      TRAFFIC_MODELS.map(async (spec) => {
        try {
          const gltf = await this.loader.loadAsync(spec.url);
          this.loadedTemplates.set(spec.type, gltf.scene);
        } catch {
          // GLB yüklenemezse yedek gövde korunur
        }
      }),
    );

    // O an aktif veya havuzda bekleyen yedek şasileri gerçek Blender modelleriyle değiştir
    for (const active of this.activeBySlot.values()) {
      this.upgradeCarToBlender(active.car);
    }
    for (const pool of this.pools.values()) {
      for (const car of pool) {
        this.upgradeCarToBlender(car);
      }
    }
  }

  /**
   * Deterministik trafik güncellemesi:
   * `serverElapsedSec`: Sunucunun ortak `startedAt` zamanından bu yana geçen saniye.
   */
  update(serverElapsedSec: number, playerS: number, spline: RoadSpline): void {
    const t = Math.max(0, serverElapsedSec);
    const minVisibleS = Math.max(28, playerS - 68);
    const maxVisibleS = playerS + 345;

    const neededSlots = new Set<string>();

    for (let laneIdx = 0; laneIdx < TRAFFIC_LANES.length; laneIdx++) {
      const lane = TRAFFIC_LANES[laneIdx];
      const speedMps = lane.speedKmh / 3.6;
      const travelDist = speedMps * t;

      // Bu şeritte [minVisibleS, maxVisibleS] aralığına düşen tam slot indeks aralığı (O(1))
      const firstSlot = Math.floor((minVisibleS - travelDist - lane.phaseOffset - 26) / lane.spacing);
      const lastSlot = Math.ceil((maxVisibleS - travelDist - lane.phaseOffset + 26) / lane.spacing);

      for (let slotIdx = firstSlot; slotIdx <= lastSlot; slotIdx++) {
        const hash = deterministicHash(this.trafficSeed, laneIdx, slotIdx);
        // ±20 m deterministik slot kayması (minimum araç aralığı >= 70 m -> asla üst üste binmez)
        const jitter = ((hash & 0xffff) / 65535 - 0.5) * 40;
        const s = slotIdx * lane.spacing + lane.phaseOffset + jitter + travelDist;

        if (s < minVisibleS || s > maxVisibleS) continue;

        const slotKey = `${laneIdx}:${slotIdx}`;
        neededSlots.add(slotKey);

        let active = this.activeBySlot.get(slotKey);
        if (!active) {
          const spec = TRAFFIC_MODELS[(hash >>> 16) % TRAFFIC_MODELS.length];
          const colorHex = CAR_PALETTE[(hash >>> 20) % CAR_PALETTE.length];
          const car = this.acquireCar(spec, colorHex);
          active = {
            slotKey,
            car,
            s,
            laneOffset: lane.offset,
            speedKmh: lane.speedKmh,
            worldPos: new THREE.Vector3(),
            yaw: 0,
            halfWidth: spec.halfWidth,
            halfLength: spec.halfLength,
          };
          this.activeBySlot.set(slotKey, active);
        }

        active.s = s;
        this.positionActiveVehicle(active, spline);
      }
    }

    // Görünür pencereden çıkan araçları nesne havuzuna iade et
    for (const [key, active] of this.activeBySlot.entries()) {
      if (!neededSlots.has(key)) {
        this.releaseCar(active.car);
        this.activeBySlot.delete(key);
      }
    }
  }

  /**
   * Oyuncu aracı ile görünür deterministik trafik araçları arasındaki 3D OBB çarpışmasını çözer.
   */
  resolvePlayerCollisions(telemetry: VehicleTelemetry): TrafficCollisionResult {
    let collided = false;
    let maxImpact = 0;

    for (const v of this.activeBySlot.values()) {
      const dx = telemetry.worldX - v.worldPos.x;
      const dz = telemetry.worldZ - v.worldPos.z;
      if (dx * dx + dz * dz > 36) continue;

      const cos = Math.cos(-v.yaw);
      const sin = Math.sin(-v.yaw);
      const localX = dx * cos + dz * sin;
      const localZ = -dx * sin + dz * cos;

      const minSepX = v.halfWidth + this.playerHalfWidth;
      const minSepZ = v.halfLength + this.playerHalfLength;

      const overlapX = minSepX - Math.abs(localX);
      const overlapZ = minSepZ - Math.abs(localZ);

      if (overlapX > 0 && overlapZ > 0) {
        collided = true;

        let pushLocalX = 0;
        let pushLocalZ = 0;

        if (overlapX < overlapZ) {
          pushLocalX = (localX >= 0 ? 1 : -1) * (overlapX + 0.04);
          maxImpact = Math.max(maxImpact, 0.35);
          telemetry.speedKmh = Math.max(0, telemetry.speedKmh * 0.94);
        } else {
          pushLocalZ = (localZ >= 0 ? 1 : -1) * (overlapZ + 0.06);
          const relSpeed = Math.abs(telemetry.speedKmh - v.speedKmh);
          maxImpact = Math.max(maxImpact, Math.min(1, relSpeed / 45));

          if (localZ > 0) {
            telemetry.speedKmh = Math.min(telemetry.speedKmh, Math.max(0, v.speedKmh - 4));
            telemetry.cruiseControl = false;
          } else {
            telemetry.speedKmh = Math.max(telemetry.speedKmh, v.speedKmh + 2);
          }
        }

        const invCos = Math.cos(v.yaw);
        const invSin = Math.sin(v.yaw);
        const worldPushX = pushLocalX * invCos + pushLocalZ * invSin;
        const worldPushZ = -pushLocalX * invSin + pushLocalZ * invCos;

        telemetry.worldX += worldPushX;
        telemetry.worldZ += worldPushZ;
      }
    }

    return { collided, impactStrength: maxImpact };
  }

  private positionActiveVehicle(active: ActiveTrafficVehicle, spline: RoadSpline): void {
    const sample = spline.sampleAt(active.s);
    const rearSample = spline.sampleAt(Math.max(0, active.s - 1.35));
    const frontSample = spline.sampleAt(active.s + 1.35);
    const exactPitch = Math.atan2(frontSample.position.y - rearSample.position.y, 2.7);
    const safeY =
      Math.max(sample.position.y, 0.5 * (rearSample.position.y + frontSample.position.y)) + 0.02;

    active.worldPos.copy(sample.position).addScaledVector(sample.right, active.laneOffset);
    active.worldPos.y = safeY;
    active.yaw = sample.yaw;

    active.car.group.position.copy(active.worldPos);
    active.car.group.rotation.order = 'YXZ';
    active.car.group.rotation.y = sample.yaw;
    active.car.group.rotation.x = exactPitch;

    // 4 tekerleğin dönüş açısı da deterministik olarak kat edilen yola bağlıdır
    const wheelAngle = -(active.s / active.car.spec.wheelRadius);
    for (const w of active.car.wheelNodes) {
      w.rotation.x = wheelAngle;
    }
  }

  private acquireCar(spec: TrafficModelSpec, colorHex: number): PooledTrafficCar {
    const pool = this.pools.get(spec.type)!;
    const car = pool.pop() ?? this.createPooledCar(spec, colorHex);
    this.setCarPaint(car, colorHex);
    car.group.visible = true;
    return car;
  }

  private releaseCar(car: PooledTrafficCar): void {
    car.group.visible = false;
    this.pools.get(car.spec.type)!.push(car);
  }

  private releaseAllActive(): void {
    for (const active of this.activeBySlot.values()) {
      this.releaseCar(active.car);
    }
    this.activeBySlot.clear();
  }

  private createPooledCar(spec: TrafficModelSpec, colorHex: number): PooledTrafficCar {
    const group = new THREE.Group();
    const bodySlot = new THREE.Group();
    group.add(bodySlot);
    this.group.add(group);

    const car: PooledTrafficCar = {
      group,
      bodySlot,
      paintMaterials: [],
      wheelNodes: [],
      spec,
      hasBlenderModel: false,
      currentColorHex: colorHex,
    };

    if (!this.upgradeCarToBlender(car)) {
      const placeholderMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        metalness: 0.6,
        roughness: 0.35,
      });
      const placeholder = new THREE.Mesh(
        new THREE.BoxGeometry(spec.halfWidth * 1.85, 0.9, spec.halfLength * 1.85),
        placeholderMat,
      );
      placeholder.position.y = 0.68;
      bodySlot.add(placeholder);
      car.paintMaterials = [placeholderMat];
    }

    return car;
  }

  private upgradeCarToBlender(car: PooledTrafficCar): boolean {
    if (car.hasBlenderModel) return true;
    const template = this.loadedTemplates.get(car.spec.type);
    if (!template) return false;

    car.bodySlot.clear();
    const clone = template.clone(true);
    const wheelNodes: THREE.Object3D[] = [];
    const paintMaterials: THREE.MeshStandardMaterial[] = [];

    clone.traverse((obj) => {
      if (obj.name.startsWith('Wheel_')) {
        wheelNodes.push(obj);
      }
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const clonedMats = mats.map((m) => {
        if (m instanceof THREE.MeshStandardMaterial && m.name === 'TrafficBodyPaint') {
          const tinted = m.clone();
          tinted.color.setHex(car.currentColorHex);
          tinted.roughness = 0.22;
          tinted.metalness = 0.76;
          tinted.envMapIntensity = 1.35;
          paintMaterials.push(tinted);
          return tinted;
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? clonedMats : clonedMats[0];
    });

    car.bodySlot.add(clone);
    this.attachSleekNightLights(car.bodySlot, car.spec);
    car.wheelNodes = wheelNodes;
    car.paintMaterials = paintMaterials;
    car.hasBlenderModel = true;
    return true;
  }

  /**
   * Performans modunda (Bloom kapalıyken) bile gece trafik araçlarını canlı ve modern gösteren
   * keskin LED far/stop şeridi ve dinamik ışık kullanmayan (0 GPU gölge yükü) yumuşak asfalt hüzmesi.
   */
  private attachSleekNightLights(slot: THREE.Group, spec: TrafficModelSpec): void {
    const hw = spec.halfWidth * 0.72;
    const hl = spec.halfLength;
    const lightY = spec.type === 'suv' ? 0.74 : 0.62;

    // Ön çift LED far + asfalt üstü yumuşak ışık hüzmesi (-Z aracın ileri yönü)
    for (const side of [-1, 1] as const) {
      const hlBar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.04), this.trafficHeadlightMat);
      hlBar.position.set(side * hw, lightY, -hl - 0.01);
      slot.add(hlBar);
    }

    const headPool = new THREE.Mesh(new THREE.PlaneGeometry(spec.halfWidth * 2.5, 7.5), this.trafficBeamMat);
    headPool.rotation.x = -Math.PI / 2;
    headPool.position.set(0, 0.04, -hl - 3.6);
    slot.add(headPool);

    // Arka modern boydan boya kırmızı LED stop şeridi + plaka ışığı + asfalt kızıl yansıması
    const tailBar = new THREE.Mesh(
      new THREE.BoxGeometry(spec.halfWidth * 1.62, 0.065, 0.045),
      this.trafficTaillightMat,
    );
    tailBar.position.set(0, lightY + 0.06, hl + 0.01);
    slot.add(tailBar);

    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.02), this.trafficPlateMat);
    plate.position.set(0, lightY - 0.16, hl + 0.015);
    slot.add(plate);

    const tailPool = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.halfWidth * 2.1, 3.4),
      this.trafficTailGlowMat,
    );
    tailPool.rotation.x = -Math.PI / 2;
    tailPool.position.set(0, 0.04, hl + 1.5);
    slot.add(tailPool);
  }

  private setCarPaint(car: PooledTrafficCar, colorHex: number): void {
    if (car.currentColorHex === colorHex) return;
    car.currentColorHex = colorHex;
    for (const m of car.paintMaterials) {
      m.color.setHex(colorHex);
    }
  }
}

import * as THREE from 'three';
import { RouteDirector } from './RouteDirector.ts';

export interface SplineSample {
  s: number; // Yol boyunca toplam mesafe (metre)
  position: THREE.Vector3;
  tangent: THREE.Vector3; // İleri birim vektör
  right: THREE.Vector3; // Yatay sağ birim vektör
  up: THREE.Vector3; // Yol yüzeyi normali
  yaw: number; // Yatay yönelim açısı (Three.js rotation.y uyumlu)
  slopePitch: number; // Yokuş eğim açısı (radyan)
  curvature: number; // Anlık viraj eğriliği (rad/m)
}

export interface RoadProjection {
  sample: SplineSample;
  lateralOffset: number; // Yol merkezine göre +sağ / -sol mesafe (metre)
  headingError: number; // Aracın yol yönüne göre açı farkı (radyan)
}

/**
 * Gerçek 3D dünya uzayı yol spline'ı:
 * - Şehir içinde sakin geniş bulvar kıvrımları + battı-çıktı / üst geçit eğimleri
 * - Çok şeritli otobanda uzun akıcı eğriler ve yumuşak tepeler (road's pin.jpg)
 * - Orman & dağ yollarında keyifli, sakin virajlar ve hafif tırmanışlar (indir 15/16 & Road.jpg)
 * - Daima su kotunun (+5m) üzerinde kalarak ground clipping ihtimalini sıfırlar.
 */
export class RoadSpline {
  private readonly step = 4; // Her 4 metrede bir kontrol noktası (WorldBuilder SUBDIVISIONS=20 ile 1:1)
  private readonly points: SplineSample[] = [];
  private readonly director = new RouteDirector();
  private heading = 0; // Başlangıçta -Z yönü
  private x = 0;
  private z = 0;

  constructor(initialLengthMeters = 900) {
    this.ensureLength(initialLengthMeters);
  }

  get maxDistance(): number {
    return this.points.length > 0 ? this.points[this.points.length - 1].s : 0;
  }

  ensureLength(targetS: number): void {
    while (this.maxDistance < targetS + this.step * 4) {
      this.appendNextSample();
    }
  }

  sampleAt(s: number): SplineSample {
    const clampedS = Math.max(0, s);
    this.ensureLength(clampedS + 20);

    const exactIdx = clampedS / this.step;
    const i0 = Math.min(this.points.length - 2, Math.floor(exactIdx));
    const i1 = i0 + 1;
    const t = Math.max(0, Math.min(1, exactIdx - i0));

    const a = this.points[i0];
    const b = this.points[i1];

    const position = new THREE.Vector3().lerpVectors(a.position, b.position, t);
    const tangent = new THREE.Vector3().lerpVectors(a.tangent, b.tangent, t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    const yaw = this.lerpAngle(a.yaw, b.yaw, t);
    const slopePitch = a.slopePitch + (b.slopePitch - a.slopePitch) * t;
    const curvature = a.curvature + (b.curvature - a.curvature) * t;

    return { s: clampedS, position, tangent, right, up, yaw, slopePitch, curvature };
  }

  projectPoint(worldPos: THREE.Vector3, carYaw: number, hintS: number): RoadProjection {
    this.ensureLength(hintS + 120);

    const startIdx = Math.max(0, Math.floor((hintS - 28) / this.step));
    const endIdx = Math.min(this.points.length - 1, Math.ceil((hintS + 48) / this.step));

    let bestIdx = startIdx;
    let bestDistSq = Infinity;
    for (let i = startIdx; i <= endIdx; i++) {
      const p = this.points[i].position;
      const dx = worldPos.x - p.x;
      const dz = worldPos.z - p.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    const baseSample = this.points[bestIdx];
    const delta = new THREE.Vector3(
      worldPos.x - baseSample.position.x,
      0,
      worldPos.z - baseSample.position.z,
    );
    const forwardProj = delta.x * baseSample.tangent.x + delta.z * baseSample.tangent.z;
    const refinedS = Math.max(0, baseSample.s + forwardProj);
    const sample = this.sampleAt(refinedS);

    const relX = worldPos.x - sample.position.x;
    const relZ = worldPos.z - sample.position.z;
    const lateralOffset = relX * sample.right.x + relZ * sample.right.z;

    const headingError = this.wrapAngle(carYaw - sample.yaw);
    return { sample, lateralOffset, headingError };
  }

  private appendNextSample(): void {
    const idx = this.points.length;
    const s = idx * this.step;
    const zone = this.director.getInfoAtS(s);

    const introBlend = Math.min(1, s / 65);
    let curvature = 0;

    if (
      zone.feature === 'underpass' ||
      zone.feature === 'overpass' ||
      zone.feature === 'highway_overpass' ||
      zone.feature === 'mountain_tunnel'
    ) {
      // Geçit, köprü, viyadük ve dağ tünellerinde pürüzsüz, güvenli hizalama
      curvature = Math.sin(s * 0.0014) * 0.0012;
    } else if (zone.biome === 'mountain') {
      // Orman & dağ yollarında akıcı, keyifli virajlar (min dönüş yarıçapı >= 215m -> arazi asla kendi üstüne katlanmaz!)
      curvature =
        Math.sin(s * 0.0042) * 0.0028 +
        Math.sin(s * 0.0019 + 1.4) * 0.0015 +
        Math.cos(s * 0.00095 + 0.7) * 0.0008;
    } else if (zone.biome === 'highway') {
      // Çok şeritli otobanda geniş, ferah eğriler
      curvature =
        Math.sin(s * 0.0021) * 0.0021 +
        Math.cos(s * 0.00095 + 1.1) * 0.0012;
    } else {
      // Palmiyeli şehir içi bulvarlarda sakin ve doğal kıvrımlar
      curvature =
        introBlend *
        (Math.sin(s * 0.0034) * 0.0026 +
          Math.sin(s * 0.0015 + 1.2) * 0.0018 +
          Math.cos(s * 0.00075 + 0.4) * 0.001);
    }

    // Yönelimi nazikçe genel kuzey koridorunda (-58°..+58°) tut: yol asla U dönüşü yapıp kendi yamacına/dağlarına çakışmaz!
    curvature -= this.heading * 0.0024;
    curvature = Math.max(-0.0046, Math.min(0.0046, curvature));

    if (idx > 0) {
      this.heading += curvature * this.step;
      const dirX = -Math.sin(this.heading);
      const dirZ = -Math.cos(this.heading);
      this.x += dirX * this.step;
      this.z += dirZ * this.step;
    }

    const y = this.computeElevation(s);
    const yAhead = this.computeElevation(s + 1.0);
    const dy = yAhead - y;

    const flatDirX = -Math.sin(this.heading);
    const flatDirZ = -Math.cos(this.heading);
    const tangent = new THREE.Vector3(flatDirX, dy, flatDirZ).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();
    const slopePitch = Math.atan2(dy, 1.0);

    this.points.push({
      s,
      position: new THREE.Vector3(this.x, y, this.z),
      tangent,
      right,
      up,
      yaw: this.heading,
      slopePitch,
      curvature,
    });
  }

  private computeElevation(s: number): number {
    const intro = Math.min(1, s / 90);
    const zone = this.director.getInfoAtS(s);
    const cs = zone.cycleS;

    // Taban dalgalı arazi yüksekliği (daima su kotunun güvenli üzerinde)
    const baseWave =
      intro *
      ((Math.sin(s * 0.0039) * 0.5 + 0.5) * 2.0 +
        (Math.sin(s * 0.00157 + 0.8) * 0.5 + 0.5) * 2.8 +
        (Math.cos(s * 0.00068) * 0.5 + 0.5) * 1.8);

    // Dağ geçidine çıkarken yumuşak panoramik yükselti (+6.5m)
    const mountainClimb = 6.5 * this.smoothBump(cs, 7600, 12800);

    // Çevre yolu çıkış ve giriş alt geçit kot farkları (gerçekçi yumuşak dalış)
    let structureDelta = 0;
    // Çevre Yolu Çıkış Alt Geçidi (chunks 68..69 -> 5440..5600 m)
    structureDelta -= 2.2 * this.smoothBump(cs, 5400, 5640);
    // Şehir Dönüş Alt Geçidi (chunks 162..163 -> 12960..13120 m)
    structureDelta -= 2.2 * this.smoothBump(cs, 12920, 13160);

    return Math.max(0.6, 2.8 + baseWave + mountainClimb + structureDelta);
  }

  private smoothBump(x: number, start: number, end: number): number {
    if (x <= start || x >= end) return 0;
    const t = (x - start) / (end - start);
    return Math.sin(t * Math.PI) * Math.sin(t * Math.PI);
  }

  private wrapAngle(a: number): number {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  private lerpAngle(a: number, b: number, t: number): number {
    return a + this.wrapAngle(b - a) * t;
  }
}

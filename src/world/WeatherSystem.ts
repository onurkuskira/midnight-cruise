import * as THREE from 'three';

const STREAK_COUNT = 320;

interface StreakData {
  // Aracın yerel koordinatlarına göre değil, dünya etrafında kayan yağmur hacmi ofsetleri
  lx: number;
  ly: number;
  lz: number;
  vy: number;
  len: number;
}

/**
 * Gerçek 3D dünya uzayındaki aracın etrafında (kabin içi hariç) süzülen
 * ince çizgisel gece yağmuru (InstancedMesh).
 */
export class WeatherSystem {
  public readonly mesh: THREE.InstancedMesh;
  public raining = true;

  private readonly streaks: StreakData[] = [];
  private readonly dummy = new THREE.Object3D();
  private readonly worldPos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const streakTex = this.createStreakTexture();
    const geo = new THREE.PlaneGeometry(0.015, 1.0);
    const mat = new THREE.MeshBasicMaterial({
      map: streakTex,
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, STREAK_COUNT);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < STREAK_COUNT; i++) {
      const s: StreakData = {
        lx: 0,
        ly: 0,
        lz: 0,
        vy: 19 + Math.random() * 10,
        len: 0.72 + Math.random() * 0.62,
      };
      this.resetStreak(s, true);
      this.streaks.push(s);
    }

    scene.add(this.mesh);
  }

  setRaining(enabled: boolean): void {
    this.raining = enabled;
    this.mesh.visible = enabled;
  }

  update(
    dt: number,
    speedKmh: number,
    carX: number,
    carY: number,
    carZ: number,
    carYaw: number,
  ): void {
    if (!this.raining) return;

    const forwardSpeed = speedKmh / 3.6;
    const slantX = Math.min(0.65, 0.08 + forwardSpeed * 0.017);
    const cosY = Math.cos(carYaw);
    const sinY = Math.sin(carYaw);

    for (let i = 0; i < STREAK_COUNT; i++) {
      const s = this.streaks[i];
      s.ly -= s.vy * dt;
      s.lz += (forwardSpeed * 0.85 + 2.2) * dt;

      if (s.ly < -0.5 || s.lz > 5.0) {
        this.resetStreak(s, false);
      }

      // Geniş Amerikan kasa kabinin içini yağmurdan tamamen boş bırak
      if (Math.abs(s.lx) < 1.34 && s.lz > -2.6 && s.lz < 2.1 && s.ly < 1.95) {
        s.lx += s.lx >= 0 ? 1.55 : -1.55;
      }

      // Yerel ofseti aracın gerçek dünya konumuna ve yönelimine dönüştür
      const wx = carX + s.lx * cosY + s.lz * sinY;
      const wy = carY + s.ly;
      const wz = carZ - s.lx * sinY + s.lz * cosY;

      this.worldPos.set(wx, wy, wz);
      this.dummy.position.copy(this.worldPos);
      this.dummy.rotation.order = 'YXZ';
      this.dummy.rotation.set(slantX, carYaw, 0.03);
      this.dummy.scale.set(1, s.len * (1 + forwardSpeed * 0.01), 1);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private resetStreak(s: StreakData, randomY: boolean): void {
    s.lx = (Math.random() - 0.5) * 24;
    s.ly = randomY ? Math.random() * 14 : 11 + Math.random() * 5;
    s.lz = -3 - Math.random() * 42;
  }

  private createStreakTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.35, 'rgba(219,234,254,0.62)');
    g.addColorStop(0.85, 'rgba(255,255,255,0.92)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(4, 0, 8, 128);
    return new THREE.CanvasTexture(c);
  }
}

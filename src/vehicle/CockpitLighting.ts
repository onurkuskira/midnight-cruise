import * as THREE from 'three';

/**
 * Kokpit içi gece aydınlatmasını ve malzeme dengesini yöneten bağımsız modül.
 * - Tüm kabin içi malzemelerde `fog = false` uygulayarak dış sisin kokpiti soluklaştırmasını engeller.
 * - Aktif Spotify albüm kapağından beslenen yumuşak kabin ambiyans ışığı (consoleAccent + footwell).
 * - Hem yerleşik kokpit hem Blender .glb modelleri için ortak çalışır.
 */
export class CockpitLighting {
  private consoleAccentLight: THREE.PointLight | null = null;
  private wheelRimLight: THREE.PointLight | null = null;
  private readonly targetAccentColor = new THREE.Color(0xa855f7);
  private readonly currentAccentColor = new THREE.Color(0xd8b4fe);

  /**
   * Kabin içi sıcak ve loş gece aydınlatmasını araca bağlar.
   */
  attachCabinLights(root: THREE.Group, driverX: number): void {
    // 1. Sıcak, loş kabin ışığı (konyak deri & ceviz ahşaba sinematik derinlik verir, grileştirmez)
    const domeFill = new THREE.PointLight(0xffd2a0, 0.66, 3.6, 1.55);
    domeFill.position.set(0, 1.44, 0.14);
    root.add(domeFill);

    // 2. Orta konsol & Spotify albüm kapağından beslenen sıcak dinamik ambiyans ışığı
    const consoleAccent = new THREE.PointLight(0xc084fc, 0.42, 2.0, 1.7);
    consoleAccent.position.set(0.0, 0.96, -0.14);
    root.add(consoleAccent);
    this.consoleAccentLight = consoleAccent;

    // 3. Sürücü direksiyon simidi & krom kadran kenarına ince ambiyans vurgusu
    const wheelRimLight = new THREE.PointLight(0xb8a3ff, 0.22, 1.0, 1.9);
    wheelRimLight.position.set(driverX, 1.06, -0.22);
    root.add(wheelRimLight);
    this.wheelRimLight = wheelRimLight;
  }

  /**
   * Aktif Spotify parçasının albüm rengini kabin içi ince ambiyans ışığına yumuşakça aktarır.
   */
  updateAmbientAccent(dt: number, albumHex: number): void {
    if (!this.consoleAccentLight) return;
    this.targetAccentColor.setHex(albumHex);
    // Sıcak kabin ışığıyla dengelenmesi için hafif yumuşatılmış ton
    this.currentAccentColor.lerp(this.targetAccentColor, Math.min(1, dt * 2.5));
    this.consoleAccentLight.color.copy(this.currentAccentColor);
    if (this.wheelRimLight) {
      this.wheelRimLight.color.copy(this.currentAccentColor).lerp(new THREE.Color(0x93c5fd), 0.4);
    }
  }

  /**
   * Bir kokpit hiyerarşisindeki (yerleşik veya Blender .glb) tüm malzemeleri
   * sis-bağımsız (`fog = false`) ve geceye uyumlu yansıma dengesine çeker.
   */
  calibrateInteriorMaterials(target: THREE.Object3D): void {
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

      for (const mat of mats) {
        if (!mat) continue;
        if ('fog' in mat) {
          (mat as THREE.MeshStandardMaterial).fog = false;
        }

        if (mat instanceof THREE.MeshPhysicalMaterial) {
          // Clearcoat kaput & vernikli ceviz ahşap PMREM yansımalarını tam korusun
          mat.envMapIntensity = Math.max(mat.envMapIntensity, mat.clearcoat > 0.5 ? 1.35 : 0.95);
          mat.needsUpdate = true;
        } else if (mat instanceof THREE.MeshStandardMaterial) {
          if (mat.metalness >= 0.9) {
            mat.envMapIntensity = 1.35;
          } else if (mat.metalness > 0.72) {
            mat.envMapIntensity = 0.95;
          } else if (mat.roughness < 0.4) {
            mat.envMapIntensity = 0.62;
          } else {
            mat.envMapIntensity = 0.46;
          }
          mat.needsUpdate = true;
        }
      }
    });
  }
}

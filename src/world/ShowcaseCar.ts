import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Lobi arka planında palmiyeli mor alacakaranlık bulvarında duran
 * Blender 5.3.0 ile modellenmiş showroom kalitesinde Açık Tavanlı Klasik GT Cabrio
 * (/assets/models/showcase_cabrio.glb) — yumuşak temas gölgesi ve otomotiv stüdyo ışıklarıyla.
 */
export class ShowcaseCar {
  public readonly group = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private readonly bodyMaterials: THREE.MeshStandardMaterial[] = [];
  private currentColorHex: string;

  constructor(scene: THREE.Scene, initialColorHex: string) {
    this.currentColorHex = initialColorHex;
    this.attachContactShadowAndStudioLights();
    this.group.position.set(2.2, 0, -5.6);
    this.group.rotation.y = -0.82;
    scene.add(this.group);

    void this.loadBlenderCabrio();
  }

  setColor(hex: string): void {
    this.currentColorHex = hex;
    for (const mat of this.bodyMaterials) {
      mat.color.set(hex);
    }
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  private async loadBlenderCabrio(): Promise<void> {
    try {
      const gltf = await this.loader.loadAsync('/assets/models/showcase_cabrio.glb');
      const model = gltf.scene;
      // Blender +Y ileri -> Three.js -Z; lobi kamera açısına +Z ön yüz hizası
      model.rotation.y = Math.PI;

      model.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (mat.name === 'BodyPaint') {
              mat.color.set(this.currentColorHex);
              mat.envMapIntensity = 1.65;
              mat.roughness = 0.16;
              mat.metalness = 0.84;
              this.bodyMaterials.push(mat);
            } else if (mat.name === 'ChromeMat' || mat.name === 'AlloyRim') {
              mat.envMapIntensity = 1.85;
            }
          }
        }
      });

      this.group.add(model);
    } catch {
      // GLB mevcut değilse sessizce geç
    }
  }

  private attachContactShadowAndStudioLights(): void {
    // 1. Aracı asfalta sağlamca oturtan yumuşak alt temas gölgesi (parlak zemin lekesi olmadan doğal duruş)
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.85, 5.65),
      new THREE.MeshBasicMaterial({
        map: this.createContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.9,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, 0.025, 0);
    this.group.add(shadowPlane);

    // 2. 4 klasik yuvarlak far için ince ve net parıltı (krom halkaları kapatıp bulandırmaz)
    const haloTex = this.createGlowTexture('#ffe2b0');
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xffdfaa,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const fx of [-0.63, -0.45, 0.45, 0.63]) {
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(fx, 0.55, 2.41);
      halo.scale.set(0.22, 0.22, 1);
      this.group.add(halo);
    }

    // 3. Asfaltta yuvarlak parlak leke oluşturmayan yönlü stüdyo ışıkları (gövde, krom ve 10 kollu jant vurgusu)
    const studioTarget = new THREE.Object3D();
    studioTarget.position.set(0, 0.55, 0);
    this.group.add(studioTarget);

    const keyDir = new THREE.DirectionalLight(0xead6ff, 1.35);
    keyDir.position.set(-5.5, 4.8, 4.5);
    keyDir.target = studioTarget;
    this.group.add(keyDir);

    const wheelRimDir = new THREE.DirectionalLight(0xffdfba, 0.95);
    wheelRimDir.position.set(-6.0, 1.8, -1.5);
    wheelRimDir.target = studioTarget;
    this.group.add(wheelRimDir);
  }

  private createContactShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 512);
    const g = ctx.createRadialGradient(128, 256, 36, 128, 256, 124);
    g.addColorStop(0, 'rgba(4, 5, 10, 0.92)');
    g.addColorStop(0.62, 'rgba(4, 5, 10, 0.62)');
    g.addColorStop(1, 'rgba(4, 5, 10, 0)');
    ctx.save();
    ctx.scale(1, 2.0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    ctx.restore();
    return new THREE.CanvasTexture(c);
  }

  private createGlowTexture(colorHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.24, colorHex);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}

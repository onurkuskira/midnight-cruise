import * as THREE from 'three';
import type { RoadSpline } from './RoadSpline.ts';

/**
 * Performanslı, ince pencere ölçekli çok katmanlı gece şehir silüeti üreteci:
 * - 3 farklı derinlik ve yükseklik katmanı (cadde önü 5-11 kat taş/tuğla, orta katman
 *   16-32 kat kademeli iş kuleleri, arka katman 40-68 kat ince gökdelenler)
 * - Yüksek çözünürlüklü (512x1024) ince ölçekli mimari pencere emissiveMap dokuları
 * - Tüm binalar InstancedMesh gruplarıyla çizilir (yüksek FPS, minimum draw call)
 */
export class CityBuilder {
  private readonly boxGeo = new THREE.BoxGeometry(1, 1, 1);

  private readonly midriseMat: THREE.MeshStandardMaterial;
  private readonly concreteTowerMat: THREE.MeshStandardMaterial;
  private readonly glassTowerMat: THREE.MeshStandardMaterial;
  private readonly storefrontMat: THREE.MeshStandardMaterial;
  private readonly roofCapMat: THREE.MeshStandardMaterial;
  private readonly signPoleMat: THREE.MeshStandardMaterial;
  private readonly greenSignMat: THREE.MeshBasicMaterial;
  private readonly redSignalMat: THREE.MeshBasicMaterial;
  private readonly greenSignalMat: THREE.MeshBasicMaterial;
  private readonly redHaloMat: THREE.SpriteMaterial;
  private readonly whiteHaloMat: THREE.SpriteMaterial;
  private readonly redCrownMat: THREE.MeshBasicMaterial;

  private readonly dummy = new THREE.Object3D();

  constructor() {
    const midTex = this.createArchitecturalWindowTexture('warm-stone');
    this.midriseMat = new THREE.MeshStandardMaterial({
      color: 0x3a3438,
      map: midTex.albedo,
      emissive: 0xffdca8,
      emissiveMap: midTex.emissive,
      emissiveIntensity: 1.02,
      roughness: 0.78,
      metalness: 0.08,
    });

    const concTex = this.createArchitecturalWindowTexture('muted-concrete');
    this.concreteTowerMat = new THREE.MeshStandardMaterial({
      color: 0x2c2e3d,
      map: concTex.albedo,
      emissive: 0xf4e1c1,
      emissiveMap: concTex.emissive,
      emissiveIntensity: 0.94,
      roughness: 0.68,
      metalness: 0.16,
    });

    const glassTex = this.createArchitecturalWindowTexture('dark-glass');
    this.glassTowerMat = new THREE.MeshStandardMaterial({
      color: 0x1e2538,
      map: glassTex.albedo,
      emissive: 0xe0eaff,
      emissiveMap: glassTex.emissive,
      emissiveIntensity: 0.98,
      roughness: 0.32,
      metalness: 0.5,
    });

    const shopTex = this.createStorefrontTexture();
    this.storefrontMat = new THREE.MeshStandardMaterial({
      color: 0x242228,
      map: shopTex.albedo,
      emissive: 0xffcf94,
      emissiveMap: shopTex.emissive,
      emissiveIntensity: 0.68,
      roughness: 0.34,
      metalness: 0.24,
    });

    this.roofCapMat = new THREE.MeshStandardMaterial({
      color: 0x181b22,
      roughness: 0.88,
      metalness: 0.1,
    });

    this.signPoleMat = new THREE.MeshStandardMaterial({
      color: 0x272e3a,
      metalness: 0.7,
      roughness: 0.38,
    });

    this.greenSignMat = new THREE.MeshBasicMaterial({
      map: this.createStreetSignTexture(),
    });

    this.redSignalMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.greenSignalMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
    this.redCrownMat = new THREE.MeshBasicMaterial({ color: 0xff3838 });

    const redGlowTex = this.createRadialGlow('#ff3b30');
    const whiteGlowTex = this.createRadialGlow('#fff0d1');

    this.redHaloMat = new THREE.SpriteMaterial({
      map: redGlowTex,
      color: 0xff453a,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.whiteHaloMat = new THREE.SpriteMaterial({
      map: whiteGlowTex,
      color: 0xffedd5,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  /**
   * 80 metrelik bir yol parçasına 3 derinlik katmanlı, farklı yüksekliklerde
   * performanslı InstancedMesh şehir binaları ve cadde sinyal direkleri yerleştirir.
   */
  populateChunk(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLength: number,
    highwayWidth: number,
    chunkIndex: number,
    withRestStop: boolean,
    coastalRight: boolean,
    cityDensity = 1.0,
    extraSetback = 0,
  ): void {
    if (cityDensity <= 0.04) return;

    const midTransforms: THREE.Matrix4[] = [];
    const concTransforms: THREE.Matrix4[] = [];
    const glassTransforms: THREE.Matrix4[] = [];
    const shopTransforms: THREE.Matrix4[] = [];
    const roofTransforms: THREE.Matrix4[] = [];
    const crownTransforms: THREE.Matrix4[] = [];

    const sides: (-1 | 1)[] = coastalRight ? [-1] : [-1, 1];
    const slots = 4;

    for (const side of sides) {
      if (withRestStop && side === 1) continue;

      for (let i = 0; i < slots; i++) {
        const seed = chunkIndex * 37 + (side > 0 ? 19 : 5) + i * 11;
        const slotWeight = (seed % 100) / 100;
        const s = startS + 10 + i * (chunkLength / slots);
        const sample = spline.sampleAt(s);

        // Banliyö geçişinde ASLA boşluk bırakma: kule yerine sıcak ışıklı sahil villaları ve kademeli teras evleri yerleştir!
        if (slotWeight > cityDensity) {
          const villaW = 10.5 + (seed % 4) * 1.4;
          const villaD = 9.0 + (seed % 3) * 1.5;
          const villaH = 5.4 + (seed % 4) * 1.3;
          const latV1 = highwayWidth / 2 + 6.5 + extraSetback + villaD * 0.5;
          const posV1 = sample.position.clone().addScaledVector(sample.right, side * latV1);

          // Ön sıra modern sahil/banliyö villası (sıcak vitrin/pencere + taş gövde + çatı)
          this.pushTransform(shopTransforms, posV1.x, posV1.y + 1.85, posV1.z, sample.yaw, villaD + 0.15, 3.3, villaW - 0.8);
          this.pushTransform(
            midTransforms,
            posV1.x,
            posV1.y + 3.3 + (villaH - 3.3) * 0.5,
            posV1.z,
            sample.yaw,
            villaD,
            Math.max(2.2, villaH - 3.3),
            villaW,
          );
          this.pushTransform(
            roofTransforms,
            posV1.x,
            posV1.y + villaH + 0.65,
            posV1.z,
            sample.yaw,
            villaD * 0.88,
            1.2,
            villaW * 0.88,
          );

          // Arka yamaçta kademeli ikinci sıra ışıklı mahalle konutları (derinlik ve sıfır boşluk!)
          const latV2 = highwayWidth / 2 + 24 + extraSetback + (seed % 5) * 2.2;
          const posV2 = sample.position.clone().addScaledVector(sample.right, side * latV2);
          const backH = 9.5 + ((seed * 7) % 10);
          this.pushTransform(
            seed % 2 === 0 ? midTransforms : concTransforms,
            posV2.x,
            posV2.y + backH * 0.5 + 0.8,
            posV2.z,
            sample.yaw,
            12.5,
            backH,
            14.2,
          );
          this.pushTransform(
            roofTransforms,
            posV2.x,
            posV2.y + backH + 1.4,
            posV2.z,
            sample.yaw,
            9.2,
            1.4,
            10.5,
          );
          continue;
        }

        const heightScale = 0.48 + cityDensity * 0.52;

        // KATMAN 1: Cadde önü taş/tuğla binalar + ışıklı zemin kat vitrinler
        const frontW = 14.5 + (seed % 4) * 1.3;
        const frontD = 11.5 + (seed % 3) * 2.2;
        const frontH = Math.max(8, (15 + ((seed * 13) % 21)) * heightScale);
        const lat1 = highwayWidth / 2 + 5.2 + extraSetback + frontD * 0.5;
        const pos1 = sample.position.clone().addScaledVector(sample.right, side * lat1);

        this.pushTransform(shopTransforms, pos1.x, pos1.y + 2.0, pos1.z, sample.yaw, frontD + 0.2, 4.0, frontW - 0.5);

        const matPick = seed % 3;
        const bodyY = pos1.y + 4.0 + (frontH - 4.0) * 0.5;
        if (matPick === 0) {
          this.pushTransform(concTransforms, pos1.x, bodyY, pos1.z, sample.yaw, frontD, frontH - 4.0, frontW);
        } else {
          this.pushTransform(midTransforms, pos1.x, bodyY, pos1.z, sample.yaw, frontD, frontH - 4.0, frontW);
        }

        this.pushTransform(
          roofTransforms,
          pos1.x,
          pos1.y + frontH + 0.9,
          pos1.z,
          sample.yaw,
          frontD * 0.62,
          1.8,
          frontW * 0.58,
        );

        // KATMAN 2: Orta derinlik kuleler (yalnızca yoğunluk > 0.45 iken)
        if (cityDensity > 0.45 && i % 2 === 0) {
          const midW = 15 + (seed % 5) * 2.0;
          const midD = 14 + (seed % 4) * 2.2;
          const midH = (30 + ((seed * 17) % 26)) * heightScale;
          const lat2 = highwayWidth / 2 + 21 + extraSetback + midD * 0.5;
          const pos2 = sample.position.clone().addScaledVector(sample.right, side * lat2);

          const targetArr = seed % 2 === 0 ? glassTransforms : concTransforms;
          this.pushTransform(targetArr, pos2.x, pos2.y + midH * 0.5 - 1.5, pos2.z, sample.yaw, midD, midH, midW);
          this.pushTransform(
            targetArr,
            pos2.x,
            pos2.y + midH + 3.2,
            pos2.z,
            sample.yaw,
            midD * 0.72,
            7.5,
            midW * 0.72,
          );
        }

        // KATMAN 3: Arka plan metropol gökdelenleri (yalnızca merkez yoğunluğu > 0.72 iken)
        if (cityDensity > 0.72 && (i === 1 || i === 3)) {
          const skyW = 16 + (seed % 4) * 2.5;
          const skyD = 16 + (seed % 3) * 2.5;
          const skyH = (58 + ((seed * 23) % 44)) * heightScale;
          const lat3 = highwayWidth / 2 + 42 + extraSetback + skyD * 0.5;
          const pos3 = sample.position.clone().addScaledVector(sample.right, side * lat3);

          this.pushTransform(
            glassTransforms,
            pos3.x,
            pos3.y + skyH * 0.5 - 3,
            pos3.z,
            sample.yaw,
            skyD,
            skyH,
            skyW,
          );

          this.pushTransform(
            roofTransforms,
            pos3.x,
            pos3.y + skyH - 1.5,
            pos3.z,
            sample.yaw,
            skyD * 0.65,
            4.5,
            skyW * 0.65,
          );
          if (skyH > 82) {
            this.pushTransform(
              crownTransforms,
              pos3.x,
              pos3.y + skyH - 3.6,
              pos3.z,
              sample.yaw,
              skyD + 0.25,
              0.55,
              skyW + 0.25,
            );
          }
        }
      }
    }

    this.addInstancedBatch(chunkGroup, this.midriseMat, midTransforms);
    this.addInstancedBatch(chunkGroup, this.concreteTowerMat, concTransforms);
    this.addInstancedBatch(chunkGroup, this.glassTowerMat, glassTransforms);
    this.addInstancedBatch(chunkGroup, this.storefrontMat, shopTransforms);
    this.addInstancedBatch(chunkGroup, this.roofCapMat, roofTransforms);
    this.addInstancedBatch(chunkGroup, this.redCrownMat, crownTransforms);

    if (!withRestStop && extraSetback === 0 && cityDensity > 0.55 && chunkIndex % 2 === 1) {
      this.addStreetSignalMast(chunkGroup, spline, startS + chunkLength * 0.65, highwayWidth, chunkIndex);
    }
  }

  /**
   * Ufukta (315 m mesafede) 3 derinlik katmanlı, ince pencereli uzak şehir silüeti
   * ve narin projektör huzmesi oluşturur.
   */
  buildDistantSkylineBackdrop(): { group: THREE.Group; searchlight: THREE.Mesh } {
    const group = new THREE.Group();

    const horizonTex = this.createDistantHorizonTexture();
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(318, 318, 96, 56, 1, true),
      new THREE.MeshBasicMaterial({
        map: horizonTex,
        transparent: true,
        opacity: 0.94,
        side: THREE.BackSide,
        depthWrite: false,
        fog: true,
      }),
    );
    ring.position.y = 34;
    group.add(ring);

    const beamTex = this.createBeamTexture();
    const searchlight = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 185),
      new THREE.MeshBasicMaterial({
        map: beamTex,
        color: 0xbfdbfe,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    searchlight.position.set(-22, 98, -275);
    searchlight.rotation.z = 0.56;
    group.add(searchlight);

    return { group, searchlight };
  }

  private pushTransform(
    list: THREE.Matrix4[],
    x: number,
    y: number,
    z: number,
    yaw: number,
    sx: number,
    sy: number,
    sz: number,
  ): void {
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, yaw, 0);
    this.dummy.scale.set(sx, sy, sz);
    this.dummy.updateMatrix();
    list.push(this.dummy.matrix.clone());
  }

  private addStreetSignalMast(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    s: number,
    highwayWidth: number,
    chunkIndex: number,
  ): void {
    const sample = spline.sampleAt(s);
    const mast = new THREE.Group();
    const side = chunkIndex % 4 === 1 ? 1 : -1;
    const basePos = sample.position
      .clone()
      .addScaledVector(sample.right, side * (highwayWidth / 2 + 1.35));
    mast.position.copy(basePos);
    mast.rotation.y = sample.yaw;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 6.8, 8), this.signPoleMat);
    pole.position.y = 3.4;
    mast.add(pole);

    const armLen = 7.4;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.14, 0.14), this.signPoleMat);
    arm.position.set(-side * (armLen * 0.5), 6.5, 0);
    mast.add(arm);

    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.56, 0.08), this.greenSignMat);
    signBoard.position.set(-side * 2.4, 6.52, 0.12);
    mast.add(signBoard);

    const isGreenPhase = chunkIndex % 3 !== 0;
    for (const offset of [4.2, 6.4]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.92, 0.34), this.signPoleMat);
      box.position.set(-side * offset, 6.05, 0.12);
      mast.add(box);

      const lamp = new THREE.Mesh(
        new THREE.CircleGeometry(0.1, 12),
        isGreenPhase ? this.greenSignalMat : this.redSignalMat,
      );
      lamp.position.set(-side * offset, isGreenPhase ? 5.8 : 6.28, 0.3);
      mast.add(lamp);

      const halo = new THREE.Sprite(isGreenPhase ? this.whiteHaloMat : this.redHaloMat);
      halo.position.set(-side * offset, isGreenPhase ? 5.8 : 6.28, 0.36);
      halo.scale.set(1.25, 1.25, 1);
      mast.add(halo);
    }

    chunkGroup.add(mast);
  }

  private addInstancedBatch(
    parent: THREE.Group,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
  ): void {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(this.boxGeo, material, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    parent.add(inst);
  }

  /**
   * 512x1024 yüksek çözünürlüklü, ince ölçekli mimari pencere dokuları üretir.
   * Kaba büyük kutu pencereler yerine gerçek gökdelen ve apartman kat ölçeği verir.
   */
  private createArchitecturalWindowTexture(
    style: 'warm-stone' | 'muted-concrete' | 'dark-glass',
  ): {
    albedo: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const w = 512;
    const h = 1024;

    const aCanvas = document.createElement('canvas');
    aCanvas.width = w;
    aCanvas.height = h;
    const aCtx = aCanvas.getContext('2d')!;

    const eCanvas = document.createElement('canvas');
    eCanvas.width = w;
    eCanvas.height = h;
    const eCtx = eCanvas.getContext('2d')!;

    const baseFill =
      style === 'warm-stone' ? '#2c2725' : style === 'muted-concrete' ? '#22262f' : '#151c29';
    aCtx.fillStyle = baseFill;
    aCtx.fillRect(0, 0, w, h);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);

    const rows = style === 'dark-glass' ? 54 : style === 'muted-concrete' ? 40 : 32;
    const cols = style === 'dark-glass' ? 24 : style === 'muted-concrete' ? 18 : 16;
    const rowH = h / rows;
    const colW = w / cols;
    const seedShift = style === 'dark-glass' ? 13 : style === 'muted-concrete' ? 5 : 1;

    // İnce dikey yapısal cephe kolonları
    aCtx.fillStyle = 'rgba(0, 0, 0, 0.26)';
    for (let c = 0; c < cols; c++) {
      aCtx.fillRect(c * colW, 0, 3, h);
    }

    for (let r = 0; r < rows; r++) {
      // Yatay kat silmesi
      aCtx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      aCtx.fillRect(0, r * rowH, w, Math.max(3, rowH * 0.28));

      // Bazı katlar karanlık ofis/boş kat olsun (gerçekçi yatay ritim)
      const floorActive = Math.sin(r * 0.85 + seedShift * 1.7) > -0.3;

      for (let c = 0; c < cols; c++) {
        const padX = style === 'dark-glass' ? 3 : 4;
        const padTop = rowH * 0.32;
        const px = c * colW + padX;
        const py = r * rowH + padTop;
        const pw = colW - padX * 2;
        const ph = rowH * 0.56;

        // Koyu cam çerçevesi
        aCtx.fillStyle = '#0b0e15';
        aCtx.fillRect(px, py, pw, ph);

        const hash = Math.sin(r * 53.7 + c * 29.3 + seedShift * 17.1) * 10000;
        const v = hash - Math.floor(hash);

        if (floorActive && v > 0.64) {
          // İnce parlaklık & renk tonu çeşitliliği (aşırı parlak blok yerine doğal oda/ofis ışığı)
          let winColor = '#e6c590';
          let emitColor = '#b89460';

          if (style === 'dark-glass') {
            if (v > 0.9) {
              winColor = '#f4ead8';
              emitColor = '#d8ccb8';
            } else if (v > 0.78) {
              winColor = '#c7ddf2';
              emitColor = '#8fb0d4';
            } else {
              winColor = '#7d92a8';
              emitColor = '#4a5d73';
            }
          } else {
            if (v > 0.88) {
              winColor = '#f5d9a6';
              emitColor = '#d4b178';
            } else if (v > 0.75) {
              winColor = '#c4a272';
              emitColor = '#8a6c45';
            } else {
              winColor = '#8ea1b5';
              emitColor = '#4e5d6e';
            }
          }

          // Perde / yarım yanan pencere detayı
          const litH = v > 0.82 ? ph - 2 : ph * 0.65;
          aCtx.fillStyle = winColor;
          aCtx.fillRect(px + 1, py + (ph - litH), pw - 2, litH);

          eCtx.fillStyle = emitColor;
          eCtx.fillRect(px + 1, py + (ph - litH), pw - 2, litH);
        }
      }
    }

    const setup = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };

    return { albedo: setup(aCanvas), emissive: setup(eCanvas) };
  }

  private createStorefrontTexture(): {
    albedo: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
  } {
    const w = 512;
    const h = 192;
    const aCanvas = document.createElement('canvas');
    aCanvas.width = w;
    aCanvas.height = h;
    const aCtx = aCanvas.getContext('2d')!;

    const eCanvas = document.createElement('canvas');
    eCanvas.width = w;
    eCanvas.height = h;
    const eCtx = eCanvas.getContext('2d')!;

    aCtx.fillStyle = '#18171a';
    aCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);

    const shops = [
      { x: 14, w: 144, open: true, tint: '#bd925f', sign: '#dbe4f0' },
      { x: 180, w: 148, open: false, tint: '#332f2e', sign: '#c84b4b' },
      { x: 350, w: 146, open: true, tint: '#a8845a', sign: '#8cb4e0' },
    ];

    for (const s of shops) {
      aCtx.fillStyle = '#0f1014';
      aCtx.fillRect(s.x, 18, s.w, 28);
      aCtx.fillStyle = s.sign;
      aCtx.fillRect(s.x + 28, 28, s.w - 56, 6);
      eCtx.fillStyle = s.sign;
      eCtx.fillRect(s.x + 28, 28, s.w - 56, 6);

      const g = aCtx.createLinearGradient(0, 52, 0, 162);
      g.addColorStop(0, s.open ? s.tint : '#1d2028');
      g.addColorStop(0.55, s.open ? '#423223' : '#13161d');
      g.addColorStop(1, '#111217');
      aCtx.fillStyle = g;
      aCtx.fillRect(s.x + 6, 52, s.w - 12, 110);

      if (s.open) {
        const eg = eCtx.createLinearGradient(0, 52, 0, 162);
        eg.addColorStop(0, s.tint);
        eg.addColorStop(0.6, '#322519');
        eg.addColorStop(1, '#000000');
        eCtx.fillStyle = eg;
        eCtx.fillRect(s.x + 6, 52, s.w - 12, 110);
      }

      aCtx.fillStyle = '#0c0d11';
      eCtx.fillStyle = '#000000';
      for (const mx of [0.33, 0.66]) {
        const bx = s.x + s.w * mx;
        aCtx.fillRect(bx, 52, 6, 110);
        eCtx.fillRect(bx, 52, 6, 110);
      }
      aCtx.fillRect(s.x + 6, 134, s.w - 12, 28);
      eCtx.fillRect(s.x + 6, 134, s.w - 12, 28);
    }

    const setup = (c: HTMLCanvasElement): THREE.CanvasTexture => {
      const t = new THREE.CanvasTexture(c);
      t.wrapS = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    return { albedo: setup(aCanvas), emissive: setup(eCanvas) };
  }

  private createStreetSignTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0a5c3c';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 56);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SAHİL CD · W 37', 128, 41);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * 3 derinlik katmanlı (uzak sisli, orta, yakın) ince pencereli gece ufuk silüeti.
   */
  private createDistantHorizonTexture(): THREE.CanvasTexture {
    const w = 2048;
    const h = 512;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    // Ufuk şehir pusu
    const haze = ctx.createLinearGradient(0, h, 0, h * 0.22);
    haze.addColorStop(0, 'rgba(52, 48, 55, 0.72)');
    haze.addColorStop(0.55, 'rgba(28, 31, 42, 0.3)');
    haze.addColorStop(1, 'rgba(16, 20, 32, 0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, w, h);

    const layers = [
      { count: 160, color: '#20232e', maxH: 290, minH: 90, winAlpha: 0.25 },
      { count: 140, color: '#161923', maxH: 245, minH: 65, winAlpha: 0.5 },
      { count: 130, color: '#0e1119', maxH: 190, minH: 48, winAlpha: 0.78 },
    ];

    layers.forEach((layer, li) => {
      for (let i = 0; i < layer.count; i++) {
        const bx = (i / layer.count) * w + Math.sin(i * 3.7 + li * 2.1) * 10;
        const bw = 9 + ((i * 7 + li * 3) % 16);
        const bh = layer.minH + ((i * 43 + li * 29) % (layer.maxH - layer.minH));

        ctx.fillStyle = layer.color;
        ctx.fillRect(bx, h - bh, bw, bh);

        // Kademeli çatı / kule ucu
        if (bh > 210) {
          ctx.fillRect(bx + bw * 0.2, h - bh - 18, bw * 0.6, 18);
          ctx.fillStyle = 'rgba(255, 62, 62, 0.85)';
          ctx.fillRect(bx + bw * 0.22, h - bh - 16, bw * 0.56, 2);
          ctx.fillStyle = 'rgba(220, 230, 245, 0.45)';
          ctx.fillRect(bx + bw * 0.48, h - bh - 48, 1.2, 30);
        }

        // Çok ince (1-2px) gerçekçi uzak gökdelen pencere noktacıkları
        for (let py = h - bh + 6; py < h - 14; py += 5) {
          for (let px = bx + 2; px < bx + bw - 2; px += 3.5) {
            const hash = Math.sin(px * 13.37 + py * 71.19 + li * 5.7) * 43758.5453;
            const v = hash - Math.floor(hash);
            if (v > 0.74) {
              const alpha = (layer.winAlpha * (0.5 + (v - 0.74) * 1.9)).toFixed(2);
              ctx.fillStyle =
                v > 0.9 ? `rgba(255, 228, 178, ${alpha})` : `rgba(196, 220, 248, ${alpha})`;
              ctx.fillRect(px, py, 1.5, 2);
            }
          }
        }
      }
    });

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBeamTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const gX = ctx.createLinearGradient(0, 0, 64, 0);
    gX.addColorStop(0, 'rgba(255,255,255,0)');
    gX.addColorStop(0.5, 'rgba(255,255,255,1)');
    gX.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gX;
    ctx.fillRect(0, 0, 64, 256);

    const gY = ctx.createLinearGradient(0, 256, 0, 0);
    gY.addColorStop(0, 'rgba(0,0,0,1)');
    gY.addColorStop(0.3, 'rgba(0,0,0,0)');
    gY.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = gY;
    ctx.fillRect(0, 0, 64, 256);
    return new THREE.CanvasTexture(c);
  }

  private createRadialGlow(colorHex: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.28, colorHex);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}

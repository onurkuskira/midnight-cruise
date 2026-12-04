import * as THREE from 'three';

interface SkyPalette {
  hour: number;
  zenith: THREE.Color;
  mid: THREE.Color;
  horizon: THREE.Color;
  glow: THREE.Color;
  fog: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  keyColor: THREE.Color;
  keyIntensity: number;
  starOpacity: number;
}

export interface SunGlareReading {
  /** 0..1 arası ham güneş göz alma şiddeti (gün doğumu ve gün batımında zirve yapar) */
  rawGlare: number;
  /** Ekran yüzdesi cinsinden güneş merkez X konumu (0..100) */
  screenX: number;
  /** Ekran yüzdesi cinsinden güneş merkez Y konumu (0..100) */
  screenY: number;
}

const SKY_KEYFRAMES: SkyPalette[] = [
  {
    hour: 0.0,
    zenith: new THREE.Color('#070b22'),
    mid: new THREE.Color('#19153c'),
    horizon: new THREE.Color('#3b2759'),
    glow: new THREE.Color('#5d3770'),
    fog: new THREE.Color('#13112b'),
    hemiSky: new THREE.Color('#7872c4'),
    hemiGround: new THREE.Color('#221b30'),
    hemiIntensity: 0.92,
    keyColor: new THREE.Color('#b8b0ec'),
    keyIntensity: 0.68,
    starOpacity: 0.85,
  },
  {
    hour: 4.6,
    zenith: new THREE.Color('#141944'),
    mid: new THREE.Color('#3c2d6e'),
    horizon: new THREE.Color('#8a4f86'),
    glow: new THREE.Color('#d47b82'),
    fog: new THREE.Color('#2b2248'),
    hemiSky: new THREE.Color('#a794e0'),
    hemiGround: new THREE.Color('#3a2940'),
    hemiIntensity: 1.24,
    keyColor: new THREE.Color('#f0b6c2'),
    keyIntensity: 0.92,
    starOpacity: 0.35,
  },
  {
    // GÜN DOĞUMU — parlak altın-turuncu alçak güneş, göz kamaştıran ışık!
    hour: 6.6,
    zenith: new THREE.Color('#284b88'),
    mid: new THREE.Color('#9f688a'),
    horizon: new THREE.Color('#ffaa62'),
    glow: new THREE.Color('#ffe29c'),
    fog: new THREE.Color('#8c6b7a'),
    hemiSky: new THREE.Color('#ffdcb0'),
    hemiGround: new THREE.Color('#5a4846'),
    hemiIntensity: 1.88,
    keyColor: new THREE.Color('#ffd38a'),
    keyIntensity: 1.85,
    starOpacity: 0.0,
  },
  {
    hour: 9.5,
    zenith: new THREE.Color('#2364b8'),
    mid: new THREE.Color('#62a2e4'),
    horizon: new THREE.Color('#c2ddf7'),
    glow: new THREE.Color('#fff1c9'),
    fog: new THREE.Color('#84a6cf'),
    hemiSky: new THREE.Color('#d6ebff'),
    hemiGround: new THREE.Color('#525866'),
    hemiIntensity: 1.95,
    keyColor: new THREE.Color('#fff3d6'),
    keyIntensity: 1.75,
    starOpacity: 0.0,
  },
  {
    hour: 13.5,
    zenith: new THREE.Color('#1c5ebe'),
    mid: new THREE.Color('#5a9ee8'),
    horizon: new THREE.Color('#c8e2fa'),
    glow: new THREE.Color('#eef6ff'),
    fog: new THREE.Color('#8aaad1'),
    hemiSky: new THREE.Color('#e0f0ff'),
    hemiGround: new THREE.Color('#585e6a'),
    hemiIntensity: 2.05,
    keyColor: new THREE.Color('#fff9eb'),
    keyIntensity: 1.82,
    starOpacity: 0.0,
  },
  {
    hour: 17.6,
    zenith: new THREE.Color('#274787'),
    mid: new THREE.Color('#9e607f'),
    horizon: new THREE.Color('#f79654'),
    glow: new THREE.Color('#ffd98a'),
    fog: new THREE.Color('#7f5a72'),
    hemiSky: new THREE.Color('#ffd2a6'),
    hemiGround: new THREE.Color('#523c42'),
    hemiIntensity: 1.72,
    keyColor: new THREE.Color('#ffc47a'),
    keyIntensity: 1.65,
    starOpacity: 0.0,
  },
  {
    // İKONİK MOR-EFLATUN ALACAKARANLIK (21:30 başlangıç atmosferi — Bloom kapalıyken bile sinematik kontrast!)
    hour: 21.5,
    zenith: new THREE.Color('#121642'),
    mid: new THREE.Color('#4f3688'),
    horizon: new THREE.Color('#c96a9a'),
    glow: new THREE.Color('#f49876'),
    fog: new THREE.Color('#261c42'),
    hemiSky: new THREE.Color('#a692e8'),
    hemiGround: new THREE.Color('#38273a'),
    hemiIntensity: 1.18,
    keyColor: new THREE.Color('#f6c3d8'),
    keyIntensity: 0.96,
    starOpacity: 0.38,
  },
  {
    hour: 24.0,
    zenith: new THREE.Color('#070b22'),
    mid: new THREE.Color('#19153c'),
    horizon: new THREE.Color('#3b2759'),
    glow: new THREE.Color('#5d3770'),
    fog: new THREE.Color('#13112b'),
    hemiSky: new THREE.Color('#7872c4'),
    hemiGround: new THREE.Color('#221b30'),
    hemiIntensity: 0.92,
    keyColor: new THREE.Color('#b8b0ec'),
    keyIntensity: 0.68,
    starOpacity: 0.85,
  },
];

/**
 * 24 Saatlik Yavaş Gece-Gündüz Döngüsü + Mor Alacakaranlık + Göz Alan Gün Doğumu Güneşi Motoru:
 * - Gece yarısı -> Şafak -> Göz kamaştıran Gün Doğumu -> Ferah Gündüz -> Gün Batımı -> Mor Alacakaranlık
 * - Gün doğumu ve gün batımında alçak güneş diski + solar glare yoğunluğu üretir;
 *   güneş gözlüğü takıldığında bu göz alma etkisi polarize filtreyle söndürülür.
 */
export class NightAtmosphere {
  private readonly scene: THREE.Scene;
  private readonly skyDome: THREE.Mesh;
  private readonly skyCanvas: HTMLCanvasElement;
  private readonly skyCtx: CanvasRenderingContext2D;
  private readonly skyTexture: THREE.CanvasTexture;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly stars: THREE.Points;
  private readonly horizonGlow: THREE.Sprite;
  private readonly horizonGlowMat: THREE.SpriteMaterial;
  private readonly sunDisc: THREE.Sprite;
  private readonly sunDiscMat: THREE.SpriteMaterial;
  private readonly sunHalo: THREE.Sprite;
  private readonly sunHaloMat: THREE.SpriteMaterial;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;

  private nightHour = 21.5;
  private currentNature = 0;
  private lastAppliedHour = -1;
  private lastAppliedNature = -1;
  private lastPaintedKey = '';
  private performanceMode = true;

  private readonly sunWorldPos = new THREE.Vector3(0, 20, -340);
  private readonly sunDir = new THREE.Vector3(0, 0.1, -1);
  private readonly camFwdTmp = new THREE.Vector3();
  private readonly camRightTmp = new THREE.Vector3();
  private readonly camUpTmp = new THREE.Vector3();

  private readonly natureTint = new THREE.Color('#354872');
  private readonly tmpZ = new THREE.Color();
  private readonly tmpM = new THREE.Color();
  private readonly tmpH = new THREE.Color();
  private readonly tmpG = new THREE.Color();
  private readonly tmpF = new THREE.Color();
  private readonly tmpHS = new THREE.Color();
  private readonly tmpHG = new THREE.Color();
  private readonly tmpKC = new THREE.Color();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;

    this.skyCanvas = document.createElement('canvas');
    this.skyCanvas.width = 64;
    this.skyCanvas.height = 256;
    this.skyCtx = this.skyCanvas.getContext('2d')!;
    this.skyTexture = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTexture.colorSpace = THREE.SRGBColorSpace;
    this.skyTexture.generateMipmaps = false;
    this.skyTexture.minFilter = THREE.LinearFilter;

    this.skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(420, 24, 16),
      new THREE.MeshBasicMaterial({
        map: this.skyTexture,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
      }),
    );
    this.scene.add(this.skyDome);

    this.hemiLight = new THREE.HemisphereLight(0xb8a3f0, 0x453145, 1.48);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xf6c9df, 1.08);
    this.keyLight.position.set(-45, 70, -75);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xffb58a, 0.58);
    this.rimLight.position.set(55, 34, 45);
    this.scene.add(this.rimLight);

    this.stars = this.createStars();
    this.scene.add(this.stars);

    this.horizonGlowMat = new THREE.SpriteMaterial({
      map: this.createTwilightGlowTexture(),
      color: 0xf4a0b8,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.horizonGlow = new THREE.Sprite(this.horizonGlowMat);
    this.horizonGlow.scale.set(280, 120, 1);
    this.scene.add(this.horizonGlow);

    // Gün doğumu / gündüz / gün batımı parlak 3B güneş diski ve göz alan halesi
    this.sunDiscMat = new THREE.SpriteMaterial({
      map: this.createSunDiscTexture(),
      color: 0xfff8dc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.sunDisc = new THREE.Sprite(this.sunDiscMat);
    this.sunDisc.scale.set(66, 66, 1);
    this.scene.add(this.sunDisc);

    this.sunHaloMat = new THREE.SpriteMaterial({
      map: this.createSunHaloTexture(),
      color: 0xffca78,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.sunHalo = new THREE.Sprite(this.sunHaloMat);
    this.sunHalo.scale.set(290, 195, 1);
    this.scene.add(this.sunHalo);

    this.envRenderTarget = this.createTwilightEnvironmentMap(renderer);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 1.18;

    this.scene.fog = new THREE.FogExp2(0x261c42, this.performanceMode ? 0.0031 : 0.0025);
    this.applyAtmosphere();
  }

  setPerformanceMode(enabled: boolean): void {
    this.performanceMode = enabled;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = enabled ? 0.0031 : 0.0025;
    }
  }

  setNightHour(hour: number): void {
    this.nightHour = ((hour % 24) + 24) % 24;
    if (Math.abs(this.nightHour - this.lastAppliedHour) >= 0.004) {
      this.applyAtmosphere();
    }
  }

  getNightHour(): number {
    return this.nightHour;
  }

  setRouteAtmosphere(natureFactor: number): void {
    this.currentNature = Math.max(0, Math.min(1, natureFactor));
    if (Math.abs(this.currentNature - this.lastAppliedNature) >= 0.01) {
      this.applyAtmosphere();
    }
  }

  update(dt: number, anchorPos?: THREE.Vector3, forwardYaw = 0): void {
    this.stars.rotation.y += dt * 0.0007;
    if (!anchorPos) return;

    this.skyDome.position.set(anchorPos.x, anchorPos.y, anchorPos.z);
    this.stars.position.set(anchorPos.x, 0, anchorPos.z);

    const glowAngle = forwardYaw + 0.08;
    const dist = 340;
    this.horizonGlow.position.set(
      anchorPos.x - Math.sin(glowAngle) * dist,
      anchorPos.y + 18,
      anchorPos.z - Math.cos(glowAngle) * dist,
    );

    // Güneşin gökyüzü yayı (05:15 doğuş -> 12:30 zirve -> 19:45 batış)
    const h = this.nightHour;
    const sunDayT = (h - 5.2) / 14.2; // 0 = doğuş, 0.5 = öğle, 1 = batış
    const sunVisible = sunDayT > -0.05 && sunDayT < 1.05;
    this.sunDisc.visible = sunVisible;
    this.sunHalo.visible = sunVisible;

    if (sunVisible) {
      const clampedT = Math.max(0, Math.min(1, sunDayT));
      const elev = Math.sin(clampedT * Math.PI); // 0 ufukta -> 1 öğle tepede
      // Gün doğumu ve batımında yolun ön ufkuna yakın konumlanarak gerçek göz alma etkisi verir
      const sunYaw = forwardYaw + (0.5 - clampedT) * 0.42;
      const sunElevY = 12 + elev * 195;

      this.sunWorldPos.set(
        anchorPos.x - Math.sin(sunYaw) * 320,
        anchorPos.y + sunElevY,
        anchorPos.z - Math.cos(sunYaw) * 320,
      );
      this.sunDisc.position.copy(this.sunWorldPos);
      this.sunHalo.position.copy(this.sunWorldPos);
      this.sunDir.subVectors(this.sunWorldPos, anchorPos).normalize();

      // Ana yönlü ışığı güneşin konumuna hizala
      this.keyLight.position.set(
        this.sunDir.x * 90,
        Math.max(24, this.sunDir.y * 120),
        this.sunDir.z * 90,
      );

      // Alçak güneşte (gün doğumu / batımı) hale çok daha geniş ve göz kamaştırıcı olur
      const lowSunFactor = 1 - Math.min(1, elev * 1.45);
      const fadeEdge = Math.min(1, Math.min((sunDayT + 0.05) / 0.1, (1.05 - sunDayT) / 0.1));
      this.sunDiscMat.opacity = Math.max(0, fadeEdge * 0.96);
      this.sunHaloMat.opacity = Math.max(0, fadeEdge * (0.45 + lowSunFactor * 0.5));
      const haloScale = 230 + lowSunFactor * 165;
      this.sunHalo.scale.set(haloScale, haloScale * 0.68, 1);
    }
  }

  /**
   * Kamera bakış yönüne ve güneşin alçaklığına göre anlık ekran-uzayı göz kamaşma (glare) şiddetini hesaplar.
   * Gün doğumu (05:30–09:00) ve gün batımı (16:45–19:30) güneşe doğru bakarken en yüksek seviyeye ulaşır.
   */
  computeSunGlare(camera: THREE.PerspectiveCamera): SunGlareReading {
    const h = this.nightHour;
    const sunDayT = (h - 5.2) / 14.2;
    if (sunDayT <= -0.02 || sunDayT >= 1.02) {
      return { rawGlare: 0, screenX: 50, screenY: 34 };
    }

    const clampedT = Math.max(0, Math.min(1, sunDayT));
    const elev = Math.sin(clampedT * Math.PI);
    const fadeEdge = Math.min(1, Math.min((sunDayT + 0.02) / 0.08, (1.02 - sunDayT) / 0.08));

    // Alçak gün doğumu/batımı güneşi çok yoğun göz alır; öğlen güneşi daha yumuşak parlaklık verir
    const lowSunPower = 0.28 + Math.pow(1 - elev, 1.35) * 0.72;

    camera.getWorldDirection(this.camFwdTmp);
    const alignment = Math.max(0, this.camFwdTmp.dot(this.sunDir));
    const directionalGlare = Math.pow(alignment, 2.2);

    // Güneşin ekran üzerindeki projeksiyonu (glare merkezini tam güneşe hizalar)
    this.camRightTmp.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this.camUpTmp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const dx = this.sunDir.dot(this.camRightTmp);
    const dy = this.sunDir.dot(this.camUpTmp);
    const screenX = Math.max(12, Math.min(88, 50 + dx * 62));
    const screenY = Math.max(10, Math.min(62, 50 - dy * 75));

    const rawGlare = Math.min(1, fadeEdge * lowSunPower * (0.28 + directionalGlare * 0.88));
    return { rawGlare, screenX, screenY };
  }

  dispose(): void {
    this.envRenderTarget.dispose();
    this.skyTexture.dispose();
  }

  private applyAtmosphere(): void {
    const h = this.nightHour;
    const n = this.currentNature;
    this.lastAppliedHour = h;
    this.lastAppliedNature = n;

    // 24 saatlik paletler arasında pürüzsüz interpolasyon
    let a = SKY_KEYFRAMES[0];
    let b = SKY_KEYFRAMES[1];
    for (let i = 0; i < SKY_KEYFRAMES.length - 1; i++) {
      if (h >= SKY_KEYFRAMES[i].hour && h <= SKY_KEYFRAMES[i + 1].hour) {
        a = SKY_KEYFRAMES[i];
        b = SKY_KEYFRAMES[i + 1];
        break;
      }
    }
    const span = Math.max(0.001, b.hour - a.hour);
    const t = Math.max(0, Math.min(1, (h - a.hour) / span));

    this.tmpZ.copy(a.zenith).lerp(b.zenith, t);
    this.tmpM.copy(a.mid).lerp(b.mid, t);
    this.tmpH.copy(a.horizon).lerp(b.horizon, t);
    this.tmpG.copy(a.glow).lerp(b.glow, t);
    this.tmpF.copy(a.fog).lerp(b.fog, t);

    // Dağ/orman bölgesinde gece sisini hafif serin alp tonuna çeker
    const isDaytime = h >= 6.5 && h <= 18.2;
    const natureBlend = isDaytime ? n * 0.14 : n * 0.28;
    this.tmpF.lerp(this.natureTint, natureBlend);

    const key = `${Math.round(h * 16)}_${Math.round(n * 20)}`;
    if (key !== this.lastPaintedKey) {
      this.lastPaintedKey = key;
      this.paintSkyGradient(
        `#${this.tmpZ.getHexString()}`,
        `#${this.tmpM.getHexString()}`,
        `#${this.tmpH.getHexString()}`,
        `#${this.tmpG.getHexString()}`,
      );
    }

    this.scene.background = this.tmpF;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.tmpF);
      const dayFogScale = isDaytime ? 0.68 : 1.0;
      this.scene.fog.density = (0.0031 * (1 - n) + 0.0022 * n) * dayFogScale;
    }

    this.tmpHS.copy(a.hemiSky).lerp(b.hemiSky, t);
    this.tmpHG.copy(a.hemiGround).lerp(b.hemiGround, t);
    this.tmpKC.copy(a.keyColor).lerp(b.keyColor, t);

    this.hemiLight.color.copy(this.tmpHS);
    this.hemiLight.groundColor.copy(this.tmpHG);
    this.hemiLight.intensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * t;

    this.keyLight.color.copy(this.tmpKC);
    this.keyLight.intensity = a.keyIntensity + (b.keyIntensity - a.keyIntensity) * t;

    this.rimLight.intensity = isDaytime ? 0.82 : 0.56;

    const starOp = a.starOpacity + (b.starOpacity - a.starOpacity) * t;
    (this.stars.material as THREE.PointsMaterial).opacity = starOp;
    this.stars.visible = starOp > 0.02;

    this.horizonGlowMat.opacity = isDaytime ? 0.22 : Math.max(0.1, 0.42 - n * 0.14);
  }

  private paintSkyGradient(zenith: string, mid: string, horizon: string, glowBand: string): void {
    const ctx = this.skyCtx;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, zenith);
    g.addColorStop(0.28, mid);
    g.addColorStop(0.45, horizon);
    g.addColorStop(0.515, glowBand);
    g.addColorStop(0.64, mid);
    g.addColorStop(1.0, '#131024');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    this.skyTexture.needsUpdate = true;
  }

  private createTwilightGlowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 12, 128, 128, 126);
    g.addColorStop(0.0, 'rgba(255, 210, 190, 0.92)');
    g.addColorStop(0.32, 'rgba(218, 128, 184, 0.52)');
    g.addColorStop(0.68, 'rgba(116, 82, 178, 0.18)');
    g.addColorStop(1.0, 'rgba(80, 56, 140, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSunDiscTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 124);
    g.addColorStop(0.0, 'rgba(255, 255, 248, 1.0)');
    g.addColorStop(0.26, 'rgba(255, 244, 206, 0.96)');
    g.addColorStop(0.55, 'rgba(255, 204, 120, 0.45)');
    g.addColorStop(1.0, 'rgba(255, 180, 90, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSunHaloTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
    g.addColorStop(0.0, 'rgba(255, 246, 212, 0.85)');
    g.addColorStop(0.28, 'rgba(255, 206, 130, 0.48)');
    g.addColorStop(0.62, 'rgba(255, 162, 92, 0.16)');
    g.addColorStop(1.0, 'rgba(255, 140, 80, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createStars(): THREE.Points {
    const count = 240;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 300 + Math.random() * 60;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.32;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) + 26;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xe9ddff,
        size: 0.95,
        transparent: true,
        opacity: 0.3,
        fog: false,
      }),
    );
  }

  private createTwilightEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x16142e);

    // 360° Riviera gece gökyüzü ve ufuk yansıma kubbesi (kaput, krom, Ray-Ban ve ıslak asfalt yansımaları — 0 FPS maliyeti!)
    const domeCanvas = document.createElement('canvas');
    domeCanvas.width = 256;
    domeCanvas.height = 128;
    const dctx = domeCanvas.getContext('2d')!;
    const dg = dctx.createLinearGradient(0, 0, 0, 128);
    dg.addColorStop(0.0, '#0a0e2c'); // derin lacivert tepe
    dg.addColorStop(0.28, '#281f5c'); // gece moru
    dg.addColorStop(0.46, '#96548a'); // alacakaranlık eflatun ufuk
    dg.addColorStop(0.51, '#f4a87c'); // sıcak kehribar ufuk parıltısı
    dg.addColorStop(0.56, '#2e2450'); // ufuk altı
    dg.addColorStop(0.75, '#13162b'); // deniz/asfalt yansıma tonu
    dg.addColorStop(1.0, '#090b16');
    dctx.fillStyle = dg;
    dctx.fillRect(0, 0, 256, 128);
    const domeTex = new THREE.CanvasTexture(domeCanvas);
    domeTex.colorSpace = THREE.SRGBColorSpace;

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(26, 24, 16),
      new THREE.MeshBasicMaterial({ map: domeTex, side: THREE.BackSide }),
    );
    envScene.add(dome);

    // Üst sokak lambası şeritleri (kaput ve direksiyon kromunda akıcı gece parıltısı oluşturur)
    const warmMat = new THREE.MeshBasicMaterial({ color: 0xffe2b8 });
    const amberMat = new THREE.MeshBasicMaterial({ color: 0xffb878 });
    const violetMat = new THREE.MeshBasicMaterial({ color: 0xc298f8 });
    const coolMoonMat = new THREE.MeshBasicMaterial({ color: 0xdce8ff });

    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mat = i % 3 === 0 ? warmMat : i % 3 === 1 ? amberMat : violetMat;
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 0.2), mat);
      strip.position.set(Math.cos(a) * 14, 4.2 + (i % 3) * 2.1, Math.sin(a) * 14);
      strip.lookAt(0, 0, 0);
      envScene.add(strip);
    }

    // Üst ay / yıldız parlak yakalama ışığı (Ray-Ban G-15 cam ve clearcoat kaput için)
    const moonCard = new THREE.Mesh(new THREE.CircleGeometry(3.2, 16), coolMoonMat);
    moonCard.position.set(-6, 16, -10);
    moonCard.lookAt(0, 0, 0);
    envScene.add(moonCard);

    const rt = pmrem.fromScene(envScene, 0.045);
    domeTex.dispose();
    pmrem.dispose();
    return rt;
  }
}

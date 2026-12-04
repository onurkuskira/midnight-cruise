import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type {
  CockpitState,
  PlayerState,
  RestStopState,
  RoomMusicState,
  SeatId,
  SteeringSide,
  VehicleTelemetry,
} from '../shared/types.ts';
import { CockpitLighting } from './CockpitLighting.ts';
import { DashboardDisplay } from './DashboardDisplay.ts';
import { DriverHandsController, type HandActionType } from './DriverHandsController.ts';
import { RearviewMirrorRenderer } from './RearviewMirrorRenderer.ts';

interface RainDrop {
  x: number;
  y: number;
  r: number;
  vy: number;
  alpha: number;
  trail: number;
}

/**
 * Kaba kutu geometrilerden tamamen arındırılmış, eğimli & kavisli ExtrudeGeometry/TubeGeometry
 * yüzeylerle şekillendirilmiş lüks restomod kokpit (referans 1, 2, 4):
 * - Kavisli konyak deri konsol & yuvarlak kubbeli çift gösterge siperliği
 * - Krom çerçeveli derin analog RPM/Hız kadranları + dijital PRNDL ekranı
 * - 3 kollu deri/krom direksiyon simidi + direksiyon kolonu & kolları
 * - Şelale formunda ceviz ahşap orta konsol, 5 krom türbin menfez, klima ekranı, vites
 * - Kavisli A-direkleri, tavan çerçevesi, yuvarlak hatlı gerçek zamanlı dikiz aynası
 * - Yüksek çözünürlüklü ön cam yağmur damlası / akış izi & silecek temizleme etkisi
 */
export class CockpitBuilder {
  public readonly root = new THREE.Group();
  public readonly mirrorRenderer = new RearviewMirrorRenderer();
  public readonly dashboardDisplay = new DashboardDisplay();
  public readonly driverHands: DriverHandsController;
  private readonly cockpitLighting = new CockpitLighting();
  private readonly shiftKnobTmp = new THREE.Vector3();

  private steeringWheel = new THREE.Group();
  private proceduralWheelVisuals = new THREE.Group();
  private steeringWheelNode: THREE.Object3D | null = null;
  private gearShifter = new THREE.Group();
  private proceduralShell = new THREE.Group();
  private proceduralInterior = new THREE.Group();
  private externalGlbRoot: THREE.Object3D | null = null;
  private readonly gltfLoader = new GLTFLoader();
  private rearviewMirror = new THREE.Group();
  private mirrorGlassMesh: THREE.Mesh | null = null;
  private readonly mirrorLiveMat: THREE.MeshBasicMaterial;
  private readonly mirrorStaticMat = new THREE.MeshStandardMaterial({
    color: 0x151c2c,
    roughness: 0.16,
    metalness: 0.88,
    fog: false,
  });
  private performanceMode = true;
  private sunglassesMesh = new THREE.Group();
  private wiperLeft = new THREE.Group();
  private wiperRight = new THREE.Group();
  private headLightLeft: THREE.SpotLight | null = null;
  private headLightRight: THREE.SpotLight | null = null;
  private sideWindows = new Map<SeatId, THREE.Mesh>();

  private rainCanvas: HTMLCanvasElement;
  private rainCtx: CanvasRenderingContext2D;
  private rainTexture: THREE.CanvasTexture;
  private windshieldRainMesh: THREE.Mesh | null = null;
  private rainDrops: RainDrop[] = [];
  private rainDrawTimer = 0;
  private rainCanvasDirty = true;

  private wiperPhase = 0;
  private lastWiperDir = 1;
  private wheelRotSmoothed = 0;
  private onWiperStroke?: () => void;

  constructor(scene: THREE.Scene) {
    scene.add(this.root);
    this.driverHands = new DriverHandsController(this.root);
    this.mirrorLiveMat = new THREE.MeshBasicMaterial({ map: this.mirrorRenderer.renderTarget.texture });

    this.rainCanvas = document.createElement('canvas');
    this.rainCanvas.width = 512;
    this.rainCanvas.height = 256;
    this.rainCtx = this.rainCanvas.getContext('2d')!;
    this.rainTexture = new THREE.CanvasTexture(this.rainCanvas);
    this.rainTexture.generateMipmaps = false;
    this.rainTexture.minFilter = THREE.LinearFilter;
  }

  setPerformanceMode(enabled: boolean): void {
    this.performanceMode = enabled;
    this.mirrorRenderer.setEnabled(!enabled);
    if (this.mirrorGlassMesh) {
      this.mirrorGlassMesh.material = enabled ? this.mirrorStaticMat : this.mirrorLiveMat;
    }
  }

  setOnWiperStroke(cb: () => void): void {
    this.onWiperStroke = cb;
  }

  triggerHandAction(type: HandActionType): void {
    this.driverHands.triggerAction(type);
  }

  setLocalSeatContext(seat: SeatId, isDriver: boolean): void {
    this.driverHands.setSeatContext(seat, isDriver);
  }

  setOnSunglassesOverlaySync(cb: (wearing: boolean) => void): void {
    this.driverHands.setOnSunglassesOverlaySync(cb);
  }

  build(carColorHex: string, steeringSide: SteeringSide): void {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.sideWindows.clear();
    this.rainDrops = [];
    this.steeringWheelNode = null;
    this.externalGlbRoot = null;
    this.proceduralInterior = new THREE.Group();
    this.proceduralShell = new THREE.Group();
    this.root.add(this.proceduralInterior, this.proceduralShell);

    const driverX = steeringSide === 'left' ? -0.52 : 0.52;
    const passengerX = -driverX;

    const woodTex = this.createWoodTexture();
    const leatherTex = this.createLeatherTexture();
    const leatherBumpTex = this.createLeatherBumpTexture();
    const seatRibTex = this.createSeatRibTexture();
    const climateTex = this.createClimateDisplayTexture();

    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(carColorHex),
      metalness: 0.72,
      roughness: 0.2,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.45,
    });
    const saddleLeatherMat = new THREE.MeshStandardMaterial({
      color: 0x764526,
      map: leatherTex,
      bumpMap: leatherBumpTex,
      bumpScale: 0.008,
      roughness: 0.58,
      metalness: 0.05,
    });
    const ribbedSeatMat = new THREE.MeshStandardMaterial({
      color: 0x7c4a2a,
      map: seatRibTex,
      bumpMap: leatherBumpTex,
      bumpScale: 0.006,
      roughness: 0.62,
      metalness: 0.04,
    });
    const darkLeatherMat = new THREE.MeshStandardMaterial({
      color: 0x3b2113,
      map: leatherTex,
      bumpMap: leatherBumpTex,
      bumpScale: 0.008,
      roughness: 0.64,
      metalness: 0.05,
    });
    const walnutWoodMat = new THREE.MeshPhysicalMaterial({
      color: 0x62361a,
      map: woodTex,
      roughness: 0.24,
      metalness: 0.12,
      clearcoat: 0.78,
      clearcoatRoughness: 0.12,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.94,
      roughness: 0.14,
    });
    const pianoBlackMat = new THREE.MeshStandardMaterial({
      color: 0x0a0d14,
      roughness: 0.18,
      metalness: 0.32,
    });
    const headlinerMat = new THREE.MeshStandardMaterial({
      color: 0x181412,
      roughness: 0.92,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.1,
      roughness: 0.06,
      metalness: 0.15,
    });

    // 1. Eğimli Dış Kaput, Çamurluk Kabartmaları & Dış Yan Aynalar
    this.buildExteriorHoodAndMirrors(bodyMat, chromeMat, pianoBlackMat);

    // 2. Eğimli & Pahlı Konyak Deri Ön Konsol (ExtrudeGeometry — kutu değil!)
    this.buildSculptedDashboard(saddleLeatherMat, darkLeatherMat, walnutWoodMat, chromeMat);

    // 3. Yuvarlak Kubbeli Gösterge Siperliği + Derin Krom Çerçeveli Analog Kadranlar
    this.buildInstrumentCluster(driverX, saddleLeatherMat, pianoBlackMat, chromeMat);

    // 4. 3 Kollu Klasik Deri & Krom Direksiyon + Direksiyon Kolonu & Kolları
    this.buildSteeringWheel(driverX, saddleLeatherMat, darkLeatherMat, chromeMat, pianoBlackMat);

    // 5. Şelale Orta Konsol: Tam Çerçeve Spotify CarPlay, 5 Krom Menfez, Klima & Animasyonlu Vites
    this.buildCenterWaterfall(
      steeringSide,
      saddleLeatherMat,
      walnutWoodMat,
      chromeMat,
      pianoBlackMat,
      climateTex,
    );

    // 6. Ön Cam Telefon Tutucu (Image 1) & Konsol Güneş Gözlüğü
    this.buildDashAccessories(steeringSide, passengerX, pianoBlackMat);

    // 7. Kavisli A-Direkleri, Tavan Çerçevesi, Ön Cam Yağmur Katmanı & Silecekler
    this.buildWindshieldAndPillars(darkLeatherMat, headlinerMat, saddleLeatherMat, walnutWoodMat, chromeMat, glassMat);

    // 8. Yuvarlak Hatlı Gerçek Zamanlı Dikiz Aynası
    this.buildRearviewMirror(pianoBlackMat, chromeMat);

    // 9. Kabuklu Dikişli Deri Koltuklar (Ön + Arka 5'li düzen, indir 10 nervürlü deri)
    this.buildSculptedSeats(ribbedSeatMat, saddleLeatherMat, darkLeatherMat, chromeMat);

    // 10. Ayrı CockpitLighting modülü ile gece kabin ışığı + sis-bağımsız malzeme kalibrasyonu
    this.cockpitLighting.attachCabinLights(this.root, driverX);
    this.cockpitLighting.calibrateInteriorMaterials(this.root);

    // 11. Güçlü, yolu net aydınlatan Geniş Amerikan Kasa Ön Farlar & Arka Stop Işığı Parıltısı
    this.headLightLeft = this.createHeadlight(-0.84);
    this.headLightRight = this.createHeadlight(0.84);

    const tailGlow = new THREE.PointLight(0xef4444, 3.0, 15, 1.6);
    tailGlow.position.set(0, 0.65, 2.3);
    this.root.add(tailGlow);

    // Blender 5.3.0 sculpted GT kabin kabuğu, Nardi direksiyon, deri koltuklar ve konsol Ray-Ban Pilot gözlüğünü yükle
    void this.tryLoadBlenderBucketSeats();
    void this.tryLoadBlenderCockpitAssets(carColorHex, leatherTex, leatherBumpTex, woodTex);
    void this.tryLoadBlenderGlb(carColorHex, steeringSide);
  }

  private async tryLoadBlenderCockpitAssets(
    carColorHex: string,
    leatherTex: THREE.CanvasTexture,
    leatherBumpTex: THREE.CanvasTexture,
    woodTex: THREE.CanvasTexture,
  ): Promise<void> {
    const [shellGltf, wheelGltf, aviatorGltf] = await Promise.all([
      this.gltfLoader.loadAsync('/assets/models/cockpit_shell.glb').catch(() => null),
      this.gltfLoader.loadAsync('/assets/models/steering_wheel_gt.glb').catch(() => null),
      this.gltfLoader.loadAsync('/assets/models/rayban_aviator.glb').catch(() => null),
    ]);

    if (shellGltf) {
      const shell = shellGltf.scene;
      const bodyPaintMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(carColorHex),
        metalness: 0.72,
        roughness: 0.19,
        clearcoat: 0.94,
        clearcoatRoughness: 0.07,
        envMapIntensity: 1.5,
        fog: false,
      });

      shell.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (!(m instanceof THREE.MeshStandardMaterial)) return;
        if (m.name === 'BodyPaint') {
          obj.material = bodyPaintMat;
        } else if (m.name === 'DashLeatherMat') {
          m.map = leatherTex;
          m.bumpMap = leatherBumpTex;
          m.bumpScale = 0.008;
          m.roughness = 0.56;
          m.metalness = 0.05;
          m.color.setHex(0x8a522e);
          m.needsUpdate = true;
        } else if (m.name === 'DarkLeatherMat') {
          m.map = leatherTex;
          m.bumpMap = leatherBumpTex;
          m.bumpScale = 0.008;
          m.roughness = 0.64;
          m.color.setHex(0x462818);
          m.needsUpdate = true;
        } else if (m.name === 'WalnutTrimMat') {
          obj.material = new THREE.MeshPhysicalMaterial({
            color: 0x6b3a1c,
            map: woodTex,
            roughness: 0.22,
            metalness: 0.1,
            clearcoat: 0.82,
            clearcoatRoughness: 0.1,
            fog: false,
          });
        } else if (m.name === 'ChromeTrimMat') {
          m.roughness = 0.11;
          m.metalness = 0.96;
          m.envMapIntensity = 1.55;
        } else if (m.name === 'SideMirrorGlassMat') {
          m.roughness = 0.05;
          m.metalness = 0.96;
          m.envMapIntensity = 1.65;
        }
      });

      this.cockpitLighting.calibrateInteriorMaterials(shell);
      this.proceduralShell.visible = false;
      this.root.add(shell);
    }

    if (wheelGltf) {
      const wheelModel = wheelGltf.scene;
      wheelModel.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (!(m instanceof THREE.MeshStandardMaterial)) return;
        if (m.name === 'WheelWalnutMat') {
          obj.material = new THREE.MeshPhysicalMaterial({
            color: 0x663618,
            map: woodTex,
            roughness: 0.2,
            metalness: 0.08,
            clearcoat: 0.85,
            clearcoatRoughness: 0.1,
            fog: false,
          });
        } else if (m.name === 'WheelLeatherMat') {
          m.map = leatherTex;
          m.bumpMap = leatherBumpTex;
          m.bumpScale = 0.007;
          m.color.setHex(0x7d4928);
          m.roughness = 0.56;
          m.needsUpdate = true;
        } else if (m.name === 'WheelChromeMat' || m.name === 'WheelCrestGold') {
          m.envMapIntensity = 1.5;
        }
      });
      this.cockpitLighting.calibrateInteriorMaterials(wheelModel);
      this.proceduralWheelVisuals.visible = false;
      this.steeringWheel.add(wheelModel);
    }

    if (aviatorGltf) {
      const trayAviator = aviatorGltf.scene;
      trayAviator.traverse((obj) => {
        obj.userData.interactAction = 'toggle_sunglasses';
        if (!(obj instanceof THREE.Mesh)) return;
        const m = obj.material;
        if (m instanceof THREE.MeshStandardMaterial) {
          m.fog = false;
          if (m.name === 'AviatorLensMat') {
            m.transparent = true;
            m.opacity = 0.84;
            m.roughness = 0.06;
            m.metalness = 0.34;
            m.envMapIntensity = 1.4;
          } else if (m.name === 'AviatorGoldMat') {
            m.envMapIntensity = 1.45;
          }
        }
      });
      trayAviator.scale.setScalar(1.06);
      trayAviator.rotation.set(0.08, Math.PI, 0);
      this.sunglassesMesh.clear();
      this.sunglassesMesh.add(trayAviator);
    }
  }

  private async tryLoadBlenderBucketSeats(): Promise<void> {
    try {
      const gltf = await this.gltfLoader.loadAsync('/assets/models/cabrio_bucket_seat.glb');
      const fallbackSeats = this.root.getObjectByName('ProceduralFrontSeats');
      if (fallbackSeats) fallbackSeats.visible = false;

      for (const sx of [-0.56, 0.56]) {
        const seatModel = gltf.scene.clone(true);
        seatModel.position.set(sx, 0.48, 0.15);
        this.cockpitLighting.calibrateInteriorMaterials(seatModel);
        this.root.add(seatModel);
      }
    } catch {
      // Yedek yerleşik ön koltuklar görünür kalır
    }
  }

  private async tryLoadBlenderGlb(carColorHex: string, steeringSide: SteeringSide): Promise<void> {
    try {
      const probe = await fetch('/api/assets');
      if (!probe.ok) return;
      const info = (await probe.json()) as { cockpitGlb?: boolean };
      if (!info.cockpitGlb) return;

      const gltf = await this.gltfLoader.loadAsync('/assets/models/cockpit.glb');
      const model = gltf.scene;
      if (steeringSide === 'right') {
        model.scale.x = -1;
      }

      model.traverse((obj) => {
        if (obj.name === 'SteeringWheel') {
          this.steeringWheelNode = obj;
        }
        if (obj instanceof THREE.Mesh) {
          if (obj.name === 'GaugeRPM') {
            obj.material = new THREE.MeshBasicMaterial({ map: this.dashboardDisplay.rpmTexture });
          } else if (obj.name === 'GaugeSpeed') {
            obj.material = new THREE.MeshBasicMaterial({ map: this.dashboardDisplay.speedTexture });
          } else if (obj.name === 'TripScreen') {
            obj.material = new THREE.MeshBasicMaterial({ map: this.dashboardDisplay.tripTexture });
          } else if (obj.name === 'CenterScreen') {
            obj.material = new THREE.MeshBasicMaterial({ map: this.dashboardDisplay.centerTexture });
          } else if (obj.name === 'RearviewMirrorGlass') {
            obj.material = new THREE.MeshBasicMaterial({
              map: this.mirrorRenderer.renderTarget.texture,
            });
          } else if (obj.name === 'BodyPaint' && obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material.color.set(carColorHex);
          }
        }
      });

      this.cockpitLighting.calibrateInteriorMaterials(model);
      this.externalGlbRoot = model;
      this.root.add(model);
    } catch {
      // Henüz cockpit.glb yoksa yerleşik kokpit sessizce kullanılır
    }
  }

  update(
    dt: number,
    elapsed: number,
    telemetry: VehicleTelemetry,
    cockpit: CockpitState,
    nightHour: number,
    restStop: RestStopState | null,
    raining: boolean,
    zoneLabel = 'Gece Şehri',
    players: PlayerState[] = [],
    liveMusic: RoomMusicState | null = null,
    serverNowMs = Date.now(),
  ): void {
    // Direksiyon dönüşü — klavye tepkisine birebir eşlik eden akıcı ve gecikmesiz simit hareketi
    const targetWheelRot = -telemetry.steeringAngle * 1.48;
    this.wheelRotSmoothed += (targetWheelRot - this.wheelRotSmoothed) * (1 - Math.exp(-15.5 * dt));
    this.steeringWheel.rotation.z = this.wheelRotSmoothed;
    if (this.steeringWheelNode) {
      this.steeringWheelNode.rotation.z = this.wheelRotSmoothed;
    }
    if (this.externalGlbRoot) {
      this.proceduralInterior.visible = false;
    }

    // Orta konsoldaki yüksek, görünür H-tipi manuel vites kolu animasyonu (N, 1, 2, 3, 4, 5)
    const gatePositions: Record<number, { rx: number; rz: number; dx: number; dz: number }> = {
      0: { rx: 0.0, rz: 0.0, dx: 0.0, dz: 0.0 },
      1: { rx: -0.2, rz: 0.14, dx: -0.02, dz: -0.022 },
      2: { rx: 0.2, rz: 0.14, dx: -0.02, dz: 0.022 },
      3: { rx: -0.2, rz: 0.0, dx: 0.0, dz: -0.022 },
      4: { rx: 0.2, rz: 0.0, dx: 0.0, dz: 0.022 },
      5: { rx: -0.2, rz: -0.14, dx: 0.02, dz: -0.022 },
    };
    const gTarget = gatePositions[telemetry.gear] ?? gatePositions[0];
    const shiftSmooth = Math.min(1, dt * 14);
    this.gearShifter.rotation.x += (gTarget.rx - this.gearShifter.rotation.x) * shiftSmooth;
    this.gearShifter.rotation.z += (gTarget.rz - this.gearShifter.rotation.z) * shiftSmooth;
    this.gearShifter.position.x += (gTarget.dx - this.gearShifter.position.x) * shiftSmooth;
    this.gearShifter.position.z += (-0.1 + gTarget.dz - this.gearShifter.position.z) * shiftSmooth;

    // Vites topuzunun yerel kokpit konumu + sürücü elleri animasyonu (sol el direksiyonda, sağ el serbest)
    this.shiftKnobTmp.set(
      this.gearShifter.position.x - Math.sin(this.gearShifter.rotation.z) * 0.145,
      this.gearShifter.position.y + 0.155,
      this.gearShifter.position.z + Math.sin(this.gearShifter.rotation.x) * 0.145,
    );
    this.driverHands.update(dt, elapsed, this.shiftKnobTmp);

    // Dikiz aynası açısı
    this.rearviewMirror.rotation.y = cockpit.mirrorAngleX;
    this.rearviewMirror.rotation.x = cockpit.mirrorAngleY;

    // Güneş gözlüğü
    this.sunglassesMesh.visible = cockpit.sunglassesWearerId === null;

    // Silecek hareketi & ses tetikleme
    let wiperNorm = 0;
    if (cockpit.wipersOn) {
      this.wiperPhase += dt * 3.1;
      const sinVal = Math.sin(this.wiperPhase);
      const dir = Math.cos(this.wiperPhase) >= 0 ? 1 : -1;
      if (dir !== this.lastWiperDir) {
        this.lastWiperDir = dir;
        this.onWiperStroke?.();
      }
      wiperNorm = sinVal * 0.5 + 0.5;
      const sweep = -1.32 + wiperNorm * 1.45;
      this.wiperLeft.rotation.z = sweep;
      this.wiperRight.rotation.z = sweep;
    } else {
      this.wiperLeft.rotation.z += (-1.32 - this.wiperLeft.rotation.z) * Math.min(1, dt * 6);
      this.wiperRight.rotation.z += (-1.32 - this.wiperRight.rotation.z) * Math.min(1, dt * 6);
    }

    this.updateWindshieldRain(dt, raining, cockpit.wipersOn, wiperNorm, telemetry.speedKmh);
    this.dashboardDisplay.update(
      dt,
      elapsed,
      telemetry,
      cockpit,
      nightHour,
      restStop,
      raining,
      zoneLabel,
      players,
      liveMusic,
      serverNowMs,
    );
    this.cockpitLighting.updateAmbientAccent(dt, this.dashboardDisplay.getCurrentAmbientHex());

    for (const [seat, mesh] of this.sideWindows.entries()) {
      const targetY = cockpit.windowsOpen[seat] ? 0.7 : 1.16;
      mesh.position.y += (targetY - mesh.position.y) * Math.min(1, dt * 6);
    }

    const intensity = cockpit.flashing
      ? 125
      : cockpit.headlights === 'high'
        ? 95
        : cockpit.headlights === 'low'
          ? 58
          : 0;
    const distance = cockpit.flashing || cockpit.headlights === 'high' ? 185 : 125;

    if (this.headLightLeft && this.headLightRight) {
      this.headLightLeft.intensity = intensity;
      this.headLightRight.intensity = intensity;
      this.headLightLeft.distance = distance;
      this.headLightRight.distance = distance;
    }
  }

  private buildExteriorHoodAndMirrors(
    bodyMat: THREE.Material,
    chromeMat: THREE.Material,
    pianoBlackMat: THREE.Material,
  ): void {
    // Geniş, kaslı Amerikan kasa kaput profili (2.10 m genişlik)
    const hoodShape = new THREE.Shape();
    hoodShape.moveTo(-1.05, 0);
    hoodShape.quadraticCurveTo(0, 0.095, 1.05, 0);
    hoodShape.lineTo(1.05, -0.06);
    hoodShape.lineTo(-1.05, -0.06);
    hoodShape.closePath();

    const hoodGeo = new THREE.ExtrudeGeometry(hoodShape, {
      depth: 1.72,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.025,
      bevelSegments: 2,
    });
    const hood = new THREE.Mesh(hoodGeo, bodyMat);
    hood.position.set(0, 0.83, -2.68);
    hood.rotation.x = 0.04;
    this.proceduralShell.add(hood);

    // Sağ & sol yuvarlak aerodinamik dış yan aynalar (geniş kapı hizasında)
    for (const side of [-1, 1]) {
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.16, 10), chromeMat);
      stalk.rotation.z = side * -1.15;
      stalk.position.set(side * 1.11, 0.97, -0.62);
      this.proceduralShell.add(stalk);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.08, 16, 12), bodyMat);
      cap.scale.set(1.4, 0.74, 0.84);
      cap.position.set(side * 1.21, 1.0, -0.61);
      this.proceduralShell.add(cap);

      const mirrorFace = new THREE.Mesh(
        new THREE.CircleGeometry(0.066, 18),
        new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.92, roughness: 0.08 }),
      );
      mirrorFace.scale.set(1.3, 0.7, 1);
      mirrorFace.position.set(side * 1.21, 1.0, -0.548);
      mirrorFace.rotation.y = side * -0.18;
      this.proceduralShell.add(mirrorFace);
    }

    // Ön cam alt ızgara şeridi (cowl)
    const cowl = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.05, 0.16), pianoBlackMat);
    cowl.position.set(0, 0.91, -0.96);
    this.proceduralShell.add(cowl);
  }

  private buildSculptedDashboard(
    saddleLeatherMat: THREE.Material,
    darkLeatherMat: THREE.Material,
    walnutWoodMat: THREE.Material,
    chromeMat: THREE.Material,
  ): void {
    // Geniş Amerikan kasa eğimli & kavisli konyak deri ön konsol (2.08 m iç genişlik)
    const dashProfile = new THREE.Shape();
    dashProfile.moveTo(-0.92, 0.91);
    dashProfile.quadraticCurveTo(-0.62, 0.985, -0.44, 0.965);
    dashProfile.quadraticCurveTo(-0.36, 0.955, -0.35, 0.89);
    dashProfile.lineTo(-0.38, 0.76);
    dashProfile.quadraticCurveTo(-0.42, 0.66, -0.54, 0.62);
    dashProfile.lineTo(-0.92, 0.62);
    dashProfile.closePath();

    const dashGeo = new THREE.ExtrudeGeometry(dashProfile, {
      depth: 2.06,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.018,
      bevelSegments: 3,
    });
    dashGeo.translate(0, 0, -1.03);
    dashGeo.rotateY(Math.PI / 2);
    dashGeo.rotateY(-Math.PI);

    const dashMain = new THREE.Mesh(dashGeo, saddleLeatherMat);
    this.proceduralShell.add(dashMain);

    const underDash = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.18, 0.42), darkLeatherMat);
    underDash.position.set(0, 0.64, -0.68);
    this.proceduralShell.add(underDash);

    // Geniş ceviz ahşap ön konsol şeridi + üst/alt ince krom çıta
    const woodStrip = new THREE.Mesh(new THREE.BoxGeometry(2.02, 0.145, 0.036), walnutWoodMat);
    woodStrip.position.set(0, 0.855, -0.378);
    woodStrip.rotation.x = -0.09;
    this.proceduralShell.add(woodStrip);

    const topTrim = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.01, 0.022), chromeMat);
    topTrim.position.set(0, 0.93, -0.372);
    this.proceduralShell.add(topTrim);

    const bottomTrim = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.01, 0.022), chromeMat);
    bottomTrim.position.set(0, 0.782, -0.382);
    this.proceduralShell.add(bottomTrim);
  }

  private buildInstrumentCluster(
    driverX: number,
    saddleLeatherMat: THREE.Material,
    pianoBlackMat: THREE.Material,
    chromeMat: THREE.Material,
  ): void {
    // Daha zarif, ince kesitli çift kemerli gösterge siperliği (hem yolu hem kadranları net bırakır)
    const archShape = new THREE.Shape();
    archShape.moveTo(-0.265, 0);
    archShape.bezierCurveTo(-0.265, 0.165, -0.12, 0.19, 0, 0.175);
    archShape.bezierCurveTo(0.12, 0.19, 0.265, 0.165, 0.265, 0);
    archShape.lineTo(0.242, 0);
    archShape.bezierCurveTo(0.242, 0.142, 0.11, 0.165, 0, 0.15);
    archShape.bezierCurveTo(-0.11, 0.165, -0.242, 0.142, -0.242, 0);
    archShape.closePath();

    const hoodGeo = new THREE.ExtrudeGeometry(archShape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.011,
      bevelSegments: 3,
    });
    const binnacle = new THREE.Mesh(hoodGeo, saddleLeatherMat);
    binnacle.position.set(driverX, 0.935, -0.65);
    this.root.add(binnacle);

    // Gösterge arka yuvası (sürücü gözüne net eğimli)
    const clusterBack = new THREE.Mesh(new THREE.PlaneGeometry(0.49, 0.16), pianoBlackMat);
    clusterBack.position.set(driverX, 1.005, -0.52);
    clusterBack.rotation.x = -0.16;
    this.root.add(clusterBack);

    // Sol RPM + Sağ KM/H derin krom yuvalı analog kadranlar
    this.addAnalogPod(driverX - 0.148, 1.006, -0.504, 0.068, this.dashboardDisplay.rpmTexture, chromeMat, pianoBlackMat);
    this.addAnalogPod(driverX + 0.148, 1.006, -0.504, 0.068, this.dashboardDisplay.speedTexture, chromeMat, pianoBlackMat);

    // Ortadaki dijital PRNDL / hız ekranı (Image 1)
    const tripScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.128, 0.094),
      new THREE.MeshBasicMaterial({ map: this.dashboardDisplay.tripTexture }),
    );
    tripScreen.position.set(driverX, 1.005, -0.505);
    tripScreen.rotation.x = -0.16;
    this.root.add(tripScreen);
  }

  private addAnalogPod(
    x: number,
    y: number,
    z: number,
    radius: number,
    texture: THREE.Texture,
    chromeMat: THREE.Material,
    darkMat: THREE.Material,
  ): void {
    const pod = new THREE.Group();
    pod.position.set(x, y, z);
    pod.rotation.x = -0.15;

    // Derin kovan gövdesi
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.006, radius + 0.006, 0.042, 32, 1, true),
      darkMat,
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = 0.01;
    pod.add(barrel);

    // Parlayan kadran yüzeyi
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 32),
      new THREE.MeshBasicMaterial({ map: texture }),
    );
    pod.add(face);

    // Parlak krom dış çember
    const bezel = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.004, 0.0065, 14, 36), chromeMat);
    bezel.position.z = 0.028;
    pod.add(bezel);

    this.root.add(pod);
  }

  private buildSteeringWheel(
    driverX: number,
    saddleLeatherMat: THREE.Material,
    darkLeatherMat: THREE.Material,
    chromeMat: THREE.Material,
    pianoBlackMat: THREE.Material,
  ): void {
    // Direksiyon kolonu gövdesi + kollar (direksiyon arkasında temiz konumlanmış)
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.062, 0.16, 18), darkLeatherMat);
    column.rotation.x = Math.PI / 2 - 0.3;
    column.position.set(driverX, 0.915, -0.46);
    this.root.add(column);

    // Far (sol) ve Silecek (sağ) kolları — ışıklı uç göstergesiyle belirgin ayrım
    const headlightRingMat = new THREE.MeshBasicMaterial({ color: 0x60a5fa });
    const wiperRingMat = new THREE.MeshBasicMaterial({ color: 0xd4c3a3 });

    for (const s of [-1, 1]) {
      const actionTag = s === -1 ? 'cycle_headlights' : 'toggle_wipers';
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.0085, 0.135, 10), pianoBlackMat);
      stalk.rotation.z = Math.PI / 2 + s * 0.14;
      stalk.position.set(driverX + s * 0.132, 0.918, -0.41);
      stalk.userData.interactAction = actionTag;
      this.root.add(stalk);

      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.01, 0.032, 12), chromeMat);
      tip.rotation.z = Math.PI / 2 + s * 0.14;
      tip.position.set(driverX + s * 0.198, 0.928, -0.41);
      tip.userData.interactAction = actionTag;
      this.root.add(tip);

      // Kol işlevini ayıran ince parlak halka (mavi = far/selektör, şampanya = silecek)
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.0112, 0.0022, 8, 18),
        s === -1 ? headlightRingMat : wiperRingMat,
      );
      band.rotation.y = Math.PI / 2;
      band.position.set(driverX + s * 0.184, 0.926, -0.41);
      this.root.add(band);
    }

    // Klasik 3 kollu konyak deri + fırçalanmış krom direksiyon simidi (steering_wheel_gt.glb yüklenince yedek gizlenir)
    this.steeringWheel = new THREE.Group();
    this.steeringWheel.position.set(driverX, 0.885, -0.3);
    this.steeringWheel.rotation.x = -0.36;

    this.proceduralWheelVisuals = new THREE.Group();
    this.steeringWheel.add(this.proceduralWheelVisuals);

    // Pürüzsüz dairesel deri simit
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.0185, 18, 48), saddleLeatherMat);
    this.proceduralWheelVisuals.add(rim);

    // Simit iç ince krom şerit detayı
    const innerRimAccent = new THREE.Mesh(new THREE.TorusGeometry(0.147, 0.0028, 8, 42), chromeMat);
    innerRimAccent.position.z = 0.006;
    this.proceduralWheelVisuals.add(innerRimAccent);

    // Düzgün yuvarlak deri korna göbeği + krom halka + klasik 3 yıldız amblemi
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.032, 28), saddleLeatherMat);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.008;
    this.proceduralWheelVisuals.add(hub);

    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.043, 0.004, 12, 32), chromeMat);
    hubRing.position.z = 0.025;
    this.proceduralWheelVisuals.add(hubRing);

    const emblemRing = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0025, 10, 24), chromeMat);
    emblemRing.position.z = 0.027;
    this.proceduralWheelVisuals.add(emblemRing);

    // Konikleştirilmiş 3 zarif krom kol (sol, sağ, alt)
    const makeSpoke = (len: number, wInner: number, wOuter: number): THREE.Mesh => {
      const s = new THREE.Shape();
      s.moveTo(-wInner / 2, 0);
      s.lineTo(wInner / 2, 0);
      s.lineTo(wOuter / 2, len);
      s.lineTo(-wOuter / 2, len);
      s.closePath();
      const g = new THREE.ExtrudeGeometry(s, {
        depth: 0.01,
        bevelEnabled: true,
        bevelThickness: 0.003,
        bevelSize: 0.0025,
        bevelSegments: 2,
      });
      return new THREE.Mesh(g, chromeMat);
    };

    const spokeLeft = makeSpoke(0.115, 0.032, 0.018);
    spokeLeft.rotation.z = Math.PI / 2 + 0.08;
    spokeLeft.position.set(-0.048, -0.004, -0.004);

    const spokeRight = makeSpoke(0.115, 0.032, 0.018);
    spokeRight.rotation.z = -Math.PI / 2 - 0.08;
    spokeRight.position.set(0.048, -0.004, -0.004);

    const spokeBottom = makeSpoke(0.116, 0.036, 0.022);
    spokeBottom.rotation.z = Math.PI;
    spokeBottom.position.set(0, -0.048, -0.004);

    this.proceduralWheelVisuals.add(spokeLeft, spokeRight, spokeBottom);
    this.root.add(this.steeringWheel);

    // Birinci şahıs sürücü ellerini direksiyona (sol el) ve serbest konsola (sağ el) bağla
    this.driverHands.attachToCockpit(this.steeringWheel, driverX < 0 ? 'left' : 'right');
  }

  private buildCenterWaterfall(
    steeringSide: SteeringSide,
    saddleLeatherMat: THREE.Material,
    walnutWoodMat: THREE.Material,
    chromeMat: THREE.Material,
    pianoBlackMat: THREE.Material,
    climateTex: THREE.Texture,
  ): void {
    // 1. Ön konsolun önünde net oturan, tüm koltuklardan düzgün görünen yüzer Spotify CarPlay Ekranı
    const driverBiasX = steeringSide === 'left' ? -0.024 : 0.024;
    const screenTiltY = steeringSide === 'left' ? 0.055 : -0.055;

    // Ekranı göğüslük üstüne zarifçe oturtan piyano siyahı yüzer ayak (pedestal)
    const mountNeck = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.065, 0.05), pianoBlackMat);
    mountNeck.position.set(driverBiasX, 0.945, -0.375);
    this.root.add(mountNeck);

    const screenGroup = new THREE.Group();
    screenGroup.position.set(driverBiasX, 1.038, -0.318);
    screenGroup.rotation.order = 'YXZ';
    screenGroup.rotation.y = screenTiltY;
    screenGroup.rotation.x = -0.085;

    const bezelChrome = new THREE.Mesh(new THREE.BoxGeometry(0.398, 0.204, 0.014), chromeMat);
    bezelChrome.position.z = -0.004;
    const bezelBlack = new THREE.Mesh(new THREE.BoxGeometry(0.388, 0.194, 0.016), pianoBlackMat);
    bezelBlack.position.z = 0.002;

    const screenMat = new THREE.MeshBasicMaterial({
      map: this.dashboardDisplay.centerTexture,
      depthTest: true,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const screenFace = new THREE.Mesh(new THREE.PlaneGeometry(0.374, 0.184), screenMat);
    screenFace.position.z = 0.014;
    screenFace.renderOrder = 6;
    screenFace.userData.interactAction = 'next_track';
    bezelBlack.userData.interactAction = 'next_track';

    screenGroup.add(bezelChrome, bezelBlack, screenFace);
    this.root.add(screenGroup);

    // 2. 5 adet derin yuvarlak krom türbin hava menfezi (geniş orta panelde ferah aralıkla)
    for (let i = 0; i < 5; i++) {
      const vx = -0.18 + i * 0.09;
      const vent = new THREE.Group();
      vent.position.set(vx, 0.835, -0.362);
      vent.rotation.x = -0.08;

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.029, 0.032, 22), pianoBlackMat);
      barrel.rotation.x = Math.PI / 2;
      const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0055, 12, 26), chromeMat);
      outerRing.position.z = 0.015;
      const centerBoss = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.016, 12), chromeMat);
      centerBoss.rotation.x = Math.PI / 2;
      centerBoss.position.z = 0.01;
      const bladeH = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.0035, 0.008), chromeMat);
      bladeH.position.z = 0.011;
      const bladeV = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.054, 0.008), chromeMat);
      bladeV.position.z = 0.011;

      vent.add(barrel, outerRing, centerBoss, bladeH, bladeV);
      this.root.add(vent);
    }

    // 3. Klima & Dörtlü Uyarı Kontrol Paneli
    const climatePanel = new THREE.Group();
    climatePanel.position.set(0.0, 0.742, -0.375);
    climatePanel.rotation.x = -0.22;

    const climateBody = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.078, 0.028), pianoBlackMat);
    const climateTrim = new THREE.Mesh(new THREE.BoxGeometry(0.418, 0.085, 0.016), chromeMat);
    climateTrim.position.z = -0.005;
    const climateScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.27, 0.058),
      new THREE.MeshBasicMaterial({ map: climateTex }),
    );
    climateScreen.position.z = 0.015;
    climatePanel.add(climateTrim, climateBody, climateScreen);

    for (const kx of [-0.165, 0.165]) {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.018, 0.022, 18), chromeMat);
      knob.rotation.x = Math.PI / 2;
      knob.position.set(kx, 0, 0.018);
      climatePanel.add(knob);
    }
    this.root.add(climatePanel);

    // 4. Temiz Hizalı Şelale Orta Tünel (ön koltuk yastıkları ve arka sırayla sıfır çakışma)
    const tunnelProfile = new THREE.Shape();
    tunnelProfile.moveTo(-0.39, 0.675);
    tunnelProfile.quadraticCurveTo(-0.33, 0.59, -0.22, 0.585);
    tunnelProfile.lineTo(0.54, 0.585);
    tunnelProfile.lineTo(0.54, 0.34);
    tunnelProfile.lineTo(-0.41, 0.34);
    tunnelProfile.closePath();

    const tunnelGeo = new THREE.ExtrudeGeometry(tunnelProfile, {
      depth: 0.3,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.015,
      bevelSegments: 3,
    });
    tunnelGeo.translate(0, 0, -0.15);
    tunnelGeo.rotateY(-Math.PI / 2);
    const tunnel = new THREE.Mesh(tunnelGeo, saddleLeatherMat);
    this.proceduralShell.add(tunnel);

    // Ceviz ahşap orta konsol üst plakası (tünel sınırları içinde tam hizalı)
    const woodDeck = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.014, 0.78), walnutWoodMat);
    woodDeck.position.set(0, 0.604, 0.09);
    this.proceduralShell.add(woodDeck);

    // Arka yolcular için şık deri kolçak kutusu (arka koltukla 20 cm ferah diz mesafesi)
    const armrestBox = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.12, 0.34), saddleLeatherMat);
    armrestBox.position.set(0, 0.665, 0.34);
    this.proceduralShell.add(armrestBox);

    // 5. Klasik Cabrio Krom H-Gate Manuel Vites Kulesi (z = -0.10, CarPlay'in 22 cm gerisinde ve 12 cm altında — sıfır temas!)
    const turretBase = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.18), saddleLeatherMat);
    turretBase.position.set(0, 0.625, -0.1);
    this.root.add(turretBase);

    const shiftBezel = new THREE.Mesh(new THREE.BoxGeometry(0.132, 0.012, 0.155), chromeMat);
    shiftBezel.position.set(0, 0.656, -0.1);
    this.root.add(shiftBezel);

    const gatePlate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.112, 0.138),
      new THREE.MeshBasicMaterial({ map: this.createShiftGateTexture() }),
    );
    gatePlate.rotation.x = -Math.PI / 2;
    gatePlate.position.set(0, 0.664, -0.1);
    this.root.add(gatePlate);

    const shiftBoot = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.06, 14), saddleLeatherMat);
    shiftBoot.position.set(0, 0.684, -0.1);
    this.root.add(shiftBoot);

    this.gearShifter = new THREE.Group();
    this.gearShifter.position.set(0, 0.665, -0.1);

    const shiftShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.135, 12), chromeMat);
    shiftShaft.position.set(0, 0.072, 0);
    this.gearShifter.add(shiftShaft);

    const shiftKnob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 18, 14), walnutWoodMat);
    shiftKnob.scale.set(1.0, 1.1, 1.04);
    shiftKnob.position.set(0, 0.148, 0);
    this.gearShifter.add(shiftKnob);

    const knobCollar = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.0038, 10, 20), chromeMat);
    knobCollar.rotation.x = Math.PI / 2;
    knobCollar.position.set(0, 0.12, 0);
    this.gearShifter.add(knobCollar);

    const knobCap = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.005, 18), chromeMat);
    knobCap.position.set(0, 0.18, 0);
    this.gearShifter.add(knobCap);
    this.root.add(this.gearShifter);

    // Döner multimedya kumanda tekeri (Image 4)
    const dialBase = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.018, 24), pianoBlackMat);
    dialBase.position.set(0, 0.62, 0.12);
    const dialRing = new THREE.Mesh(new THREE.TorusGeometry(0.033, 0.0045, 10, 28), chromeMat);
    dialRing.rotation.x = Math.PI / 2;
    dialRing.position.set(0, 0.631, 0.12);
    this.root.add(dialBase, dialRing);
  }

  private buildDashAccessories(
    _steeringSide: SteeringSide,
    passengerX: number,
    pianoBlackMat: THREE.Material,
  ): void {
    // Konsoldaki güneş gözlüğü (yolcu tarafında geniş deri tepsi üstünde)
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.008, 0.11), pianoBlackMat);
    tray.position.set(passengerX * 1.0, 0.985, -0.56);
    this.root.add(tray);

    this.sunglassesMesh = new THREE.Group();
    this.sunglassesMesh.position.set(passengerX * 1.0, 1.005, -0.56);
    this.sunglassesMesh.rotation.y = passengerX > 0 ? -0.24 : 0.24;
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x0b101a,
      metalness: 0.92,
      roughness: 0.08,
    });
    const goldFrameMat = new THREE.MeshStandardMaterial({
      color: 0xd8c39e,
      metalness: 0.9,
      roughness: 0.18,
    });
    const lensL = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.036, 0.008), lensMat);
    lensL.position.x = -0.04;
    const lensR = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.036, 0.008), lensMat);
    lensR.position.x = 0.04;
    const rimL = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.005), goldFrameMat);
    rimL.position.set(-0.04, 0, -0.002);
    const rimR = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.005), goldFrameMat);
    rimR.position.set(0.04, 0, -0.002);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.006, 0.006), goldFrameMat);
    bridge.position.y = 0.008;
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.095), goldFrameMat);
    armL.position.set(-0.072, 0.008, -0.048);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.095), goldFrameMat);
    armR.position.set(0.072, 0.008, -0.048);
    this.sunglassesMesh.add(lensL, lensR, rimL, rimR, bridge, armL, armR);
    this.sunglassesMesh.traverse((o) => {
      o.userData.interactAction = 'toggle_sunglasses';
    });
    tray.userData.interactAction = 'toggle_sunglasses';
    this.root.add(this.sunglassesMesh);
  }

  private buildWindshieldAndPillars(
    darkLeatherMat: THREE.Material,
    headlinerMat: THREE.Material,
    saddleLeatherMat: THREE.Material,
    walnutWoodMat: THREE.Material,
    chromeMat: THREE.Material,
    glassMat: THREE.Material,
  ): void {
    // Açık Tavanlı (Cabrio) Klasik Ön Cam Çerçevesi — B/C direkleri ve tavan kaldırılarak gökyüzü tamamen açıldı!
    for (const side of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 1.04, 0.92, -0.84),
        new THREE.Vector3(side * 0.995, 1.24, -0.66),
        new THREE.Vector3(side * 0.945, 1.5, -0.45),
      ]);
      const aPillar = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.036, 10, false), darkLeatherMat);
      this.proceduralShell.add(aPillar);

      // Cabrio zarif dış krom ön cam çerçeve çıtası
      const chromePillarCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 1.065, 0.92, -0.86),
        new THREE.Vector3(side * 1.018, 1.24, -0.68),
        new THREE.Vector3(side * 0.968, 1.505, -0.47),
      ]);
      this.proceduralShell.add(
        new THREE.Mesh(new THREE.TubeGeometry(chromePillarCurve, 14, 0.012, 8, false), chromeMat),
      );

      // Kapı iç panelleri (cabrio bel hattı + ceviz ahşap + krom üst çıta)
      const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.6, 2.34), saddleLeatherMat);
      doorPanel.position.set(side * 1.05, 0.63, 0.36);
      this.proceduralShell.add(doorPanel);

      const armrest = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.72, 6, 12), darkLeatherMat);
      armrest.rotation.x = Math.PI / 2;
      armrest.position.set(side * 0.995, 0.74, -0.02);
      this.proceduralShell.add(armrest);

      const doorWood = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.08, 2.04), walnutWoodMat);
      doorWood.position.set(side * 1.002, 0.85, 0.36);
      this.proceduralShell.add(doorWood);

      const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.024, 0.11), chromeMat);
      doorHandle.position.set(side * 0.99, 0.85, -0.18);
      this.proceduralShell.add(doorHandle);

      const windowSill = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 2.26), chromeMat);
      windowSill.position.set(side * 1.018, 0.928, 0.36);
      this.proceduralShell.add(windowSill);

      const switchGlowMat = new THREE.MeshBasicMaterial({ color: 0x1db954 });
      for (const swZ of [-0.14, 0.88]) {
        const swPanel = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.016, 0.095), headlinerMat);
        swPanel.position.set(side * 0.992, 0.778, swZ);
        swPanel.userData.interactAction = 'toggle_window';
        const swLed = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.006, 0.03), switchGlowMat);
        swLed.position.set(side * 0.988, 0.788, swZ);
        swLed.userData.interactAction = 'toggle_window';
        this.root.add(swPanel, swLed);
      }

      const frontSeat: SeatId = side < 0 ? 'front-left' : 'front-right';
      const rearSeat: SeatId = side < 0 ? 'rear-left' : 'rear-right';

      // Çerçevesiz cabrio yan camları (X ile kapının içine iner)
      const frontWin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.52, 0.96), glassMat.clone());
      frontWin.position.set(side * 1.04, 1.17, -0.1);
      this.sideWindows.set(frontSeat, frontWin);
      this.root.add(frontWin);

      const rearWin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.5, 0.92), glassMat.clone());
      rearWin.position.set(side * 1.04, 1.16, 0.94);
      this.sideWindows.set(rearSeat, rearWin);
      this.root.add(rearWin);

      // Arka yolcu kapı içi krom tutamak (açık tavanlı cabrio için kapı üstü tutamak)
      const grab = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.14, 6, 10), chromeMat);
      grab.rotation.x = Math.PI / 2;
      grab.position.set(side * 0.985, 0.84, 0.92);
      this.proceduralShell.add(grab);
    }

    // Cabrio ince krom & deri ön cam üst kirişi (arkası tamamen açık gökyüzü!)
    const headerCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.955, 1.5, -0.45),
      new THREE.Vector3(0, 1.528, -0.48),
      new THREE.Vector3(0.955, 1.5, -0.45),
    ]);
    this.proceduralShell.add(
      new THREE.Mesh(new THREE.TubeGeometry(headerCurve, 18, 0.034, 10, false), darkLeatherMat),
    );

    const headerChrome = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.97, 1.512, -0.47),
      new THREE.Vector3(0, 1.54, -0.5),
      new THREE.Vector3(0.97, 1.512, -0.47),
    ]);
    this.proceduralShell.add(
      new THREE.Mesh(new THREE.TubeGeometry(headerChrome, 18, 0.011, 8, false), chromeMat),
    );

    const floor = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.06, 2.48), headlinerMat);
    floor.position.set(0, 0.34, 0.44);
    this.proceduralShell.add(floor);

    // Cabrio katlanmış tente kılıfı (tonneau cover) + çift krom roadster koruma barları
    const tonneau = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.18, 0.56), saddleLeatherMat);
    tonneau.position.set(0, 0.94, 1.54);
    this.proceduralShell.add(tonneau);

    const tonneauChrome = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.022, 0.032), chromeMat);
    tonneauChrome.position.set(0, 1.03, 1.27);
    this.proceduralShell.add(tonneauChrome);

    for (const rx of [-0.56, 0.56]) {
      const rollHoop = new THREE.Mesh(
        new THREE.TorusGeometry(0.18, 0.022, 10, 22, Math.PI),
        chromeMat,
      );
      rollHoop.position.set(rx, 1.12, 1.42);
      this.proceduralShell.add(rollHoop);
    }

    // Panoramik ön cam yağmur katmanı & geniş silecek kolları
    const windshieldRain = new THREE.Mesh(
      new THREE.PlaneGeometry(2.02, 0.8),
      new THREE.MeshBasicMaterial({
        map: this.rainTexture,
        transparent: true,
        depthWrite: false,
        opacity: 0.94,
      }),
    );
    windshieldRain.position.set(0, 1.25, -0.68);
    windshieldRain.rotation.x = 0.56;
    windshieldRain.visible = false;
    this.windshieldRainMesh = windshieldRain;
    this.root.add(windshieldRain);

    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.45 });
    this.wiperLeft = new THREE.Group();
    this.wiperLeft.position.set(-0.46, 0.96, -0.84);
    const bladeL = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.62, 0.015), bladeMat);
    bladeL.position.set(0, 0.31, 0);
    this.wiperLeft.add(bladeL);
    this.wiperLeft.rotation.z = -1.32;
    this.root.add(this.wiperLeft);

    this.wiperRight = new THREE.Group();
    this.wiperRight.position.set(0.28, 0.96, -0.84);
    const bladeR = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.62, 0.015), bladeMat);
    bladeR.position.set(0, 0.31, 0);
    this.wiperRight.add(bladeR);
    this.wiperRight.rotation.z = -1.32;
    this.root.add(this.wiperRight);
  }

  private buildRearviewMirror(pianoBlackMat: THREE.Material, chromeMat: THREE.Material): void {
    this.rearviewMirror = new THREE.Group();
    this.rearviewMirror.position.set(0, 1.39, -0.54);
    this.rearviewMirror.userData.interactAction = 'adjust_mirror';

    // Tavan kirişinden inen kavisli ayna ayağı
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.16, 0.04),
      new THREE.Vector3(0, 0.09, -0.02),
      new THREE.Vector3(0, 0.01, -0.01),
    ]);
    const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 10, 0.01, 8, false), pianoBlackMat);
    this.rearviewMirror.add(stem);

    // Yuvarlatılmış dikiz aynası kasası (ExtrudeGeometry)
    const w = 0.138;
    const h = 0.038;
    const r = 0.014;
    const shape = new THREE.Shape();
    shape.moveTo(-w + r, -h);
    shape.lineTo(w - r, -h);
    shape.quadraticCurveTo(w, -h, w, -h + r);
    shape.lineTo(w, h - r);
    shape.quadraticCurveTo(w, h, w - r, h);
    shape.lineTo(-w + r, h);
    shape.quadraticCurveTo(-w, h, -w, h - r);
    shape.lineTo(-w, -h + r);
    shape.quadraticCurveTo(-w, -h, -w + r, -h);

    const frameGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.02,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    frameGeo.translate(0, 0, -0.018);
    const frame = new THREE.Mesh(frameGeo, pianoBlackMat);

    const thinChrome = new THREE.Mesh(new THREE.BoxGeometry(0.268, 0.068, 0.004), chromeMat);
    thinChrome.position.z = 0.004;

    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.258, 0.062),
      this.performanceMode ? this.mirrorStaticMat : this.mirrorLiveMat,
    );
    glass.position.z = 0.008;
    this.mirrorGlassMesh = glass;

    this.rearviewMirror.add(frame, thinChrome, glass);
    this.mirrorRenderer.attachToMirror(this.rearviewMirror);
    this.root.add(this.rearviewMirror);
  }

  private buildSculptedSeats(
    ribbedMat: THREE.Material,
    saddleMat: THREE.Material,
    darkMat: THREE.Material,
    chromeMat: THREE.Material,
  ): void {
    // Ön 2 geniş nervürlü deri koltuk (cabrio_bucket_seat.glb yüklenince Blender modeliyle otomatik değişir)
    const frontSeatsFallback = new THREE.Group();
    frontSeatsFallback.name = 'ProceduralFrontSeats';
    this.root.add(frontSeatsFallback);

    for (const x of [-0.56, 0.56]) {
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.13, 0.48), ribbedMat);
      cushion.position.set(x, 0.56, 0.15);
      frontSeatsFallback.add(cushion);

      for (const b of [-0.22, 0.22]) {
        const bolster = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.36, 6, 12), saddleMat);
        bolster.rotation.x = Math.PI / 2;
        bolster.position.set(x + b, 0.605, 0.15);
        frontSeatsFallback.add(bolster);

        const sideSupport = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.42, 6, 12), saddleMat);
        sideSupport.position.set(x + b, 0.87, 0.36);
        sideSupport.rotation.x = -0.14;
        frontSeatsFallback.add(sideSupport);
      }

      const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.09), ribbedMat);
      back.position.set(x, 0.86, 0.39);
      back.rotation.x = -0.14;
      frontSeatsFallback.add(back);

      for (const px of [-0.055, 0.055]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.07, 8), chromeMat);
        post.position.set(x + px, 1.135, 0.43);
        frontSeatsFallback.add(post);
      }
      // Kompakt lüks başlık (ön kamera arkasında temiz kalır, arka yolcuların ön cam görüşünü kesmez)
      const hr = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.11, 6, 14), darkMat);
      hr.rotation.z = Math.PI / 2;
      hr.position.set(x, 1.195, 0.44);
      frontSeatsFallback.add(hr);
    }

    // Arka 3 koltuklu geniş deri sıra (cockpit_shell.glb yüklenince Blender pahlı koltuğuyla değişir)
    const rearCushion = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.14, 0.52), ribbedMat);
    rearCushion.position.set(0, 0.58, 1.04);
    this.proceduralShell.add(rearCushion);

    const rearBack = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.52, 0.12), ribbedMat);
    rearBack.position.set(0, 0.9, 1.28);
    rearBack.rotation.x = -0.14;
    this.proceduralShell.add(rearBack);

    for (const divX of [-0.31, 0.31]) {
      const divider = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.42, 6, 10), saddleMat);
      divider.position.set(divX, 0.88, 1.23);
      divider.rotation.x = -0.14;
      this.proceduralShell.add(divider);
    }

    for (const x of [-0.56, 0, 0.56]) {
      for (const px of [-0.05, 0.05]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.065, 8), chromeMat);
        post.position.set(x + px, 1.175, 1.32);
        this.proceduralShell.add(post);
      }
      const hr = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.1, 6, 12), darkMat);
      hr.rotation.z = Math.PI / 2;
      hr.position.set(x, 1.23, 1.33);
      this.proceduralShell.add(hr);
    }
  }

  private updateWindshieldRain(
    dt: number,
    raining: boolean,
    wipersOn: boolean,
    wiperNorm: number,
    speedKmh: number,
  ): void {
    // Kuru havada ve damla kalmadığında 0 CPU + 0 GPU doku yüklemesi + ön cam alfa düzlemini gizle!
    if (!raining && this.rainDrops.length === 0) {
      if (this.rainCanvasDirty) {
        this.rainCtx.clearRect(0, 0, this.rainCanvas.width, this.rainCanvas.height);
        this.rainTexture.needsUpdate = true;
        this.rainCanvasDirty = false;
      }
      if (this.windshieldRainMesh) this.windshieldRainMesh.visible = false;
      return;
    }

    if (this.windshieldRainMesh) this.windshieldRainMesh.visible = true;
    this.rainDrawTimer += dt;
    if (this.rainDrawTimer < 0.055) return;
    const stepDt = this.rainDrawTimer;
    this.rainDrawTimer = 0;

    const ctx = this.rainCtx;
    const w = this.rainCanvas.width;
    const h = this.rainCanvas.height;

    if (raining && this.rainDrops.length < 160) {
      const spawnCount = 3 + Math.floor(speedKmh / 40);
      for (let i = 0; i < spawnCount; i++) {
        this.rainDrops.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 0.65 + Math.random() * 0.95,
          vy: 10 + Math.random() * 16 + speedKmh * 0.22,
          alpha: 0.14 + Math.random() * 0.2,
          trail: 3 + Math.random() * 6,
        });
      }
    }

    ctx.clearRect(0, 0, w, h);

    // Silecek kollarının temizlediği iki yay
    const sweepAngle = -Math.PI * 0.08 + wiperNorm * Math.PI * 0.82;
    const pivots = [
      { x: w * 0.3, y: h * 0.98 },
      { x: w * 0.68, y: h * 0.98 },
    ];

    const kept: RainDrop[] = [];
    for (const drop of this.rainDrops) {
      drop.y += drop.vy * stepDt;
      if (!raining) drop.alpha -= stepDt * 0.4;

      let wiped = false;
      if (wipersOn) {
        for (const p of pivots) {
          const dx = drop.x - p.x;
          const dy = p.y - drop.y;
          const dist = Math.hypot(dx, dy);
          if (dist < 220 && dy > 0) {
            const ang = Math.atan2(dy, dx);
            if (Math.abs(ang - sweepAngle) < 0.22) {
              wiped = true;
              break;
            }
          }
        }
      }

      if (!wiped && drop.y < h + 10 && drop.alpha > 0.02) {
        kept.push(drop);

        // İnce zarif su akış izi
        ctx.strokeStyle = `rgba(186, 230, 253, ${(drop.alpha * 0.28).toFixed(2)})`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(drop.x, drop.y - drop.trail);
        ctx.lineTo(drop.x, drop.y);
        ctx.stroke();

        // İnce mikro yağmur damlası
        ctx.beginPath();
        ctx.ellipse(drop.x, drop.y, drop.r * 0.8, drop.r * 1.15, 0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(219, 234, 254, ${(drop.alpha * 0.52).toFixed(2)})`;
        ctx.fill();

        // Damlada mikro parıltı
        ctx.beginPath();
        ctx.arc(drop.x - drop.r * 0.2, drop.y - drop.r * 0.2, drop.r * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 245, 224, ${(drop.alpha * 0.7).toFixed(2)})`;
        ctx.fill();
      }
    }
    this.rainDrops = kept;
    this.rainCanvasDirty = true;
    this.rainTexture.needsUpdate = true;
  }

  private createHeadlight(offsetX: number): THREE.SpotLight {
    const light = new THREE.SpotLight(0xfff4de, 58, 125, Math.PI / 3.4, 0.62, 1.0);
    light.position.set(offsetX, 0.72, -2.45);
    const target = new THREE.Object3D();
    target.position.set(offsetX * 1.4, -0.1, -45);
    this.root.add(target);
    light.target = target;
    this.root.add(light);
    return light;
  }

  private createShiftGateTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 320;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#14171f';
    ctx.fillRect(0, 0, 256, 320);

    // Fırçalanmış metal H-gate kanalları
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';

    // Yatay N kanalı
    ctx.beginPath();
    ctx.moveTo(52, 160);
    ctx.lineTo(204, 160);
    ctx.stroke();

    // 1-2, 3-4, 5 dikey kanalları
    for (const gx of [52, 128, 204]) {
      ctx.beginPath();
      ctx.moveTo(gx, 64);
      ctx.lineTo(gx, gx === 204 ? 160 : 256);
      ctx.stroke();
    }

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('1', 52, 46);
    ctx.fillText('3', 128, 46);
    ctx.fillText('5', 204, 46);
    ctx.fillText('2', 52, 294);
    ctx.fillText('4', 128, 294);
    ctx.fillStyle = '#1ed760';
    ctx.fillText('N', 204, 212);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createClimateDisplayTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#080b10';
    ctx.fillRect(0, 0, 256, 64);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText('22.5°', 16, 34);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('AUTO', 22, 50);

    // Kırmızı dörtlü uyarı üçgeni (Image 2)
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(128, 16);
    ctx.lineTo(143, 44);
    ctx.lineTo(113, 44);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('22.0°', 240, 34);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('A/C ON', 238, 50);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createWoodTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#4e2b14';
    ctx.fillRect(0, 0, 256, 128);
    for (let y = 0; y < 128; y += 3) {
      ctx.strokeStyle = y % 6 === 0 ? 'rgba(26, 12, 4, 0.42)' : 'rgba(138, 84, 42, 0.26)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(85, y + Math.sin(y * 0.2) * 3, 175, y - Math.cos(y * 0.15) * 3, 256, y);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createLeatherTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#855231';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2400; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,224,194,0.05)';
      ctx.fillRect(x, y, 2, 2);
    }
    // İnce dikiş hatları
    ctx.strokeStyle = 'rgba(26, 12, 5, 0.28)';
    ctx.lineWidth = 1.2;
    for (let x = 24; x < 256; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Klasik dikişli nervürlü (pleated) tütün deri koltuk dokusu (indir 10.jpg).
   */
  private createSeatRibTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#8a5533';
    ctx.fillRect(0, 0, 256, 256);

    const ribCount = 8;
    const ribW = 256 / ribCount;
    for (let i = 0; i < ribCount; i++) {
      const x = i * ribW;
      const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
      g.addColorStop(0.0, '#4f2c17');
      g.addColorStop(0.18, '#8a5533');
      g.addColorStop(0.5, '#9d643f');
      g.addColorStop(0.82, '#824e2d');
      g.addColorStop(1.0, '#4a2915');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, ribW, 256);

      // İnce dikiş izleri
      ctx.strokeStyle = 'rgba(28, 13, 5, 0.42)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + 1.5, 0);
      ctx.lineTo(x + 1.5, 256);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // İnce deri gözenekleri (perfore doku)
    ctx.fillStyle = 'rgba(20, 10, 4, 0.16)';
    for (let y = 6; y < 256; y += 8) {
      for (let x = 8; x < 256; x += 8) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Mikro-dokulu Nappa deri kabartma (bump) haritası — torpido, kapı ve direksiyonda plastik hissini kırar.
   */
  private createLeatherBumpTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4200; i++) {
      const x = (i * 73) % 256;
      const y = (i * 137 + ((i >> 4) * 19)) % 256;
      const shade = i % 2 === 0 ? 156 : 102;
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(x, y, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    return tex;
  }
}

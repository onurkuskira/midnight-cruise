import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CityBuilder } from './CityBuilder.ts';
import type { RoadSpline } from './RoadSpline.ts';
import { RouteDirector, type RouteZoneInfo } from './RouteDirector.ts';
import { ScenicNatureBuilder } from './ScenicNatureBuilder.ts';
import { TransitionStructures } from './TransitionStructures.ts';

export const HIGHWAY_WIDTH = 13.8; // 3 ferah şehir bulvarı şeridi + kenar omuzları
const CHUNK_LENGTH = 80;
const SUBDIVISIONS = 20;
const AHEAD_DISTANCE_HIGH = 480;
const AHEAD_DISTANCE_PERF = 320;
const BEHIND_DISTANCE = 120;

interface WorldChunk {
  index: number;
  startS: number;
  group: THREE.Group;
  hasRestStop: boolean;
}

export interface WorldRestStopBay {
  s: number;
  name: string;
  position: THREE.Vector3;
  right: THREE.Vector3;
}

/**
 * Gerçek 3D dünya uzayında SABİT duran ince dokulu ıslak asfalt cadde/bulvar,
 * belirgin şerit çizgileri, çift taraflı korkuluk/bariyer, düzenli sokak lambaları,
 * kaldırım ağaçları, reflektör dubaları, otobüs durakları ve CityBuilder şehir dokusunu yönetir.
 */
export class WorldBuilder {
  public readonly group = new THREE.Group();

  private readonly spline: RoadSpline;
  private readonly director = new RouteDirector();
  private readonly cityBuilder = new CityBuilder();
  private readonly transitionStructures = new TransitionStructures();
  private readonly scenicBuilder = new ScenicNatureBuilder();
  private readonly chunks = new Map<number, WorldChunk>();
  private readonly restStopBays = new Map<number, WorldRestStopBay>();
  private aheadDistance = AHEAD_DISTANCE_PERF;

  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly sidewalkMat: THREE.MeshStandardMaterial;
  private readonly curbMat: THREE.MeshStandardMaterial;
  private readonly groundMat: THREE.MeshStandardMaterial;
  private readonly barrierMat: THREE.MeshStandardMaterial;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly bulbMat: THREE.MeshBasicMaterial;
  private readonly glowSpriteMat: THREE.SpriteMaterial;
  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly foliageMat: THREE.MeshStandardMaterial;
  private readonly bollardMat: THREE.MeshStandardMaterial;
  private readonly reflectorWhiteMat: THREE.MeshBasicMaterial;
  private readonly reflectorAmberMat: THREE.MeshBasicMaterial;
  private readonly shelterGlassMat: THREE.MeshStandardMaterial;
  private readonly shelterAdMat: THREE.MeshBasicMaterial;
  private readonly waterMesh: THREE.Mesh;
  private readonly skylineGroup: THREE.Group;
  private readonly searchlight: THREE.Mesh;

  // Paylaşımlı çevre objesi geometrileri (InstancedMesh ile ~5x daha az draw call & sıfır chunk GC!)
  private readonly postGeo = new THREE.BoxGeometry(0.1, 0.72, 0.1);
  private readonly bollardGeo = new THREE.CylinderGeometry(0.065, 0.08, 0.82, 8);
  private readonly trunkGeo = new THREE.CylinderGeometry(0.11, 0.16, 2.5, 7);
  private readonly reflectorGeo = new THREE.BoxGeometry(0.06, 0.09, 0.16);
  private readonly lampPoleGeo = new THREE.CylinderGeometry(0.07, 0.105, 7.6, 7);
  private readonly lampCollarGeo = new THREE.CylinderGeometry(0.16, 0.19, 0.7, 7);
  private readonly lampArmGeo = new THREE.BoxGeometry(2.2, 0.08, 0.08);
  private readonly lampHousingGeo = new THREE.BoxGeometry(0.68, 0.12, 0.28);
  private readonly lampBulbGeo = new THREE.BoxGeometry(0.54, 0.06, 0.22);
  private readonly lampPoolGeo = new THREE.PlaneGeometry(7.8, 10.5);
  private canopyGeo: THREE.BufferGeometry;
  private sculptedLampPostGeo: THREE.BufferGeometry | null = null;
  private sculptedLampLensGeo: THREE.BufferGeometry | null = null;
  private readonly gltfLoader = new GLTFLoader();

  private readonly restStopSignTex: THREE.CanvasTexture;
  private readonly advanceSignTex: THREE.CanvasTexture;

  constructor(scene: THREE.Scene, spline: RoadSpline) {
    this.spline = spline;
    this.canopyGeo = this.createOrganicSidewalkCanopyGeo();
    this.restStopSignTex = this.createRestStopFasciaTexture();
    this.advanceSignTex = this.createAdvanceRestSignTexture();

    const asphalt = this.createAsphaltTextures();
    this.roadMat = new THREE.MeshStandardMaterial({
      map: asphalt.albedo,
      roughnessMap: asphalt.roughness,
      bumpMap: asphalt.bump,
      bumpScale: 0.042,
      roughness: 0.34,
      metalness: 0.22,
      envMapIntensity: 1.28,
    });

    this.sidewalkMat = new THREE.MeshStandardMaterial({
      color: 0x2f333d,
      roughness: 0.86,
      metalness: 0.06,
    });

    this.curbMat = new THREE.MeshStandardMaterial({
      color: 0x454b58,
      roughness: 0.82,
      metalness: 0.08,
    });

    this.groundMat = new THREE.MeshStandardMaterial({
      color: 0x151821,
      roughness: 0.94,
      metalness: 0.04,
    });

    this.barrierMat = new THREE.MeshStandardMaterial({
      color: 0x383e4e,
      roughness: 0.58,
      metalness: 0.45,
    });

    this.poleMat = new THREE.MeshStandardMaterial({
      color: 0x252c38,
      metalness: 0.65,
      roughness: 0.38,
    });

    this.bulbMat = new THREE.MeshBasicMaterial({ color: 0xffebd0 });

    const lampHaloTex = this.createRadialGlowTexture('#ffd9a0');
    this.glowSpriteMat = new THREE.SpriteMaterial({
      map: lampHaloTex,
      color: 0xffdca8,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Sokak lambasının yola düşen doğal, yumuşak dağılmış ışık havuzu (göz yormaz)
    const softPoolTex = this.createSoftRoadPoolTexture();
    this.poolMat = new THREE.MeshBasicMaterial({
      map: softPoolTex,
      color: 0xffdfb2,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
    });

    this.trunkMat = new THREE.MeshStandardMaterial({ color: 0x262028, roughness: 0.94 });
    this.foliageMat = new THREE.MeshStandardMaterial({ color: 0x182530, roughness: 0.96 });
    this.bollardMat = new THREE.MeshStandardMaterial({
      color: 0x2c323e,
      metalness: 0.5,
      roughness: 0.45,
    });
    this.reflectorWhiteMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
    this.reflectorAmberMat = new THREE.MeshBasicMaterial({ color: 0xf5c06a });
    this.shelterGlassMat = new THREE.MeshStandardMaterial({
      color: 0x8fb0d4,
      transparent: true,
      opacity: 0.22,
      roughness: 0.15,
      metalness: 0.3,
    });
    this.shelterAdMat = new THREE.MeshBasicMaterial({
      map: this.createBusShelterPosterTexture(),
    });

    const waterMat = new THREE.MeshStandardMaterial({
      map: this.createTwilightSeaTexture(),
      color: 0x2c3c6b,
      emissive: 0x1a1c3f,
      emissiveIntensity: 0.46,
      roughness: 0.22,
      metalness: 0.66,
    });
    this.waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(2200, 2200), waterMat);
    this.waterMesh.rotation.x = -Math.PI / 2;
    this.waterMesh.position.y = 0.5;
    this.group.add(this.waterMesh);

    const skyline = this.cityBuilder.buildDistantSkylineBackdrop();
    this.skylineGroup = skyline.group;
    this.searchlight = skyline.searchlight;
    this.group.add(this.skylineGroup);

    scene.add(this.group);
    this.update(0, 0, new THREE.Vector3(0, 0, 0), 8);
    void this.loadBlenderEnvProps();
  }

  private async loadBlenderEnvProps(): Promise<void> {
    try {
      const gltf = await this.gltfLoader.loadAsync('/assets/models/env_props.glb');
      const extractGeo = (name: string): THREE.BufferGeometry | null => {
        const obj = gltf.scene.getObjectByName(name);
        if (obj instanceof THREE.Mesh && obj.geometry) {
          const g = obj.geometry.clone();
          g.userData.shared = true;
          return g;
        }
        return null;
      };

      const lampPost = extractGeo('LampPostSculpted');
      const lampLens = extractGeo('LampLensSculpted');
      const boulevardCanopy = extractGeo('BoulevardCanopySculpted');
      const palmCrown = extractGeo('PalmCrownSculpted');
      const pineTier = extractGeo('PineTierSculpted');

      if (lampPost && lampLens) {
        this.sculptedLampPostGeo = lampPost;
        this.sculptedLampLensGeo = lampLens;
      }
      if (boulevardCanopy) {
        this.canopyGeo = boulevardCanopy;
      }
      this.scenicBuilder.applyBlenderProps(palmCrown, pineTier, boulevardCanopy);

      // Başlangıçta oluşturulmuş ilk chunk'ları da anında yeni Blender sokak lambası & ağaçlarına yükselt
      const existingEntries = Array.from(this.chunks.values());
      for (const chunk of existingEntries) {
        const customName = this.restStopBays.get(chunk.index)?.name;
        this.disposeChunk(chunk);
        this.chunks.delete(chunk.index);
        this.createChunk(chunk.index, chunk.hasRestStop, customName);
      }
    } catch {
      // env_props.glb yüklenemezse yerleşik geometriler sessizce korunur
    }
  }

  /**
   * Performans modunda ileri görüş chunk mesafesini 480 m -> 320 m'ye düşürerek
   * çizilen geometri yükünü ~%30 azaltır.
   */
  setPerformanceMode(enabled: boolean): void {
    this.aheadDistance = enabled ? AHEAD_DISTANCE_PERF : AHEAD_DISTANCE_HIGH;
  }

  /**
   * Rota başlangıcında / ani bölge atlamasında yakın chunk'ları anında hazırlar.
   */
  prewarmAround(currentS: number, cameraWorldPos: THREE.Vector3): void {
    this.update(currentS, 0, cameraWorldPos, 8);
  }

  getZoneAt(s: number): RouteZoneInfo {
    return this.director.getInfoAtS(s);
  }

  setWetAsphalt(wet: boolean): void {
    // Islak gece asfaltı parıltısı — gökyüzü ve sokak lambalarını yumuşakça yansıtır (ayna sertliği yok)
    this.roadMat.roughness = wet ? 0.30 : 0.72;
    this.roadMat.metalness = wet ? 0.24 : 0.08;
    this.roadMat.envMapIntensity = wet ? 1.35 : 0.85;
  }

  scheduleRestStopAhead(currentS: number, stopName: string): WorldRestStopBay {
    let targetChunkIdx = Math.max(2, Math.floor((currentS + 280) / CHUNK_LENGTH));
    // Kavşak, battı-çıktı veya viyadük içine denk gelirse bir sonraki açık düzlüğe kaydır
    while (this.director.getChunkFeature(targetChunkIdx) !== 'none') {
      targetChunkIdx++;
    }
    const existing = this.restStopBays.get(targetChunkIdx);
    if (existing) return existing;

    const oldChunk = this.chunks.get(targetChunkIdx);
    if (oldChunk) {
      this.disposeChunk(oldChunk);
      this.chunks.delete(targetChunkIdx);
    }

    const bay = this.createChunk(targetChunkIdx, true, stopName);
    return bay!;
  }

  getNearestUpcomingRestStop(currentS: number): WorldRestStopBay | null {
    let best: WorldRestStopBay | null = null;
    let bestDelta = Infinity;
    for (const bay of this.restStopBays.values()) {
      const delta = bay.s - currentS;
      if (delta > -30 && delta < 420 && delta < bestDelta) {
        bestDelta = delta;
        best = bay;
      }
    }
    return best;
  }

  update(
    currentS: number,
    elapsed: number,
    cameraWorldPos: THREE.Vector3,
    maxChunksPerFrame = 1,
  ): void {
    this.spline.ensureLength(currentS + this.aheadDistance + CHUNK_LENGTH);

    const minChunk = Math.max(0, Math.floor((currentS - BEHIND_DISTANCE) / CHUNK_LENGTH));
    const maxChunk = Math.floor((currentS + this.aheadDistance) / CHUNK_LENGTH);

    for (const [idx, chunk] of this.chunks.entries()) {
      if (idx < minChunk || idx > maxChunk + 1) {
        this.disposeChunk(chunk);
        this.chunks.delete(idx);
        this.restStopBays.delete(idx);
      }
    }

    // Her karede en fazla 1 yeni chunk üret (80 m'de bir tek karelik senkron takılmayı önler).
    // Odaya geç katılım / ani konum atlamasında boşluk oluşmaması için eksik > 4 ise 3'e kadar hızlandır.
    let missingCount = 0;
    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (!this.chunks.has(idx)) missingCount++;
    }
    const frameBudget = missingCount > 4 ? Math.max(maxChunksPerFrame, 3) : maxChunksPerFrame;

    let createdThisFrame = 0;
    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (!this.chunks.has(idx)) {
        const autoRestStop = this.isAutoRestStopChunk(idx);
        this.createChunk(idx, autoRestStop);
        createdThisFrame += 1;
        if (createdThisFrame >= frameBudget) {
          break;
        }
      }
    }

    const activeZone = this.director.getInfoAtS(currentS);
    const hideWater =
      activeZone.biome === 'mountain' ||
      activeZone.feature === 'underpass' ||
      activeZone.feature === 'mountain_tunnel';
    const currentRoadY = this.spline.sampleAt(currentS).position.y;

    this.waterMesh.visible = !hideWater;
    this.waterMesh.position.x = cameraWorldPos.x;
    this.waterMesh.position.z = cameraWorldPos.z;
    // Deniz seviyesini daima yol kotunun güvenle altında tut (alt geçit/çukurlarda asfalt üstüne taşma sıfır)
    this.waterMesh.position.y = Math.min(1.4, currentRoadY - 3.2);

    // Şehir ve sahil palmiyeli bölgelerde mor alacakaranlık silüetini göster; dağ/orman ve tünellerde gizle
    this.skylineGroup.visible =
      activeZone.natureFactor < 0.62 && activeZone.feature !== 'mountain_tunnel';
    this.skylineGroup.position.set(cameraWorldPos.x, 0, cameraWorldPos.z);
    this.searchlight.rotation.z = 0.56 + Math.sin(elapsed * 0.25) * 0.1;
  }

  private createChunk(
    index: number,
    withRestStop: boolean,
    customStopName?: string,
  ): WorldRestStopBay | null {
    const startS = index * CHUNK_LENGTH;
    const chunkGroup = new THREE.Group();
    const zone = this.director.getInfoAtS(startS + CHUNK_LENGTH * 0.5);
    const cycleChunkIdx = Math.floor(zone.cycleS / CHUNK_LENGTH);

    // =========================================================================
    // A) ORMANLIK YAMAÇLAR, TAŞ İSTİNAT DUVARLARI, DAĞ TÜNELLERİ & ALP VADİSİ
    // =========================================================================
    if (zone.biome === 'mountain') {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2,
          0,
          0,
          this.scenicBuilder.mountainRoadMat,
          CHUNK_LENGTH / 18,
        ),
      );

      if (zone.feature === 'mountain_tunnel') {
        this.scenicBuilder.buildMountainTunnelChunk(
          chunkGroup,
          this.spline,
          startS,
          CHUNK_LENGTH,
          HIGHWAY_WIDTH,
          index,
          zone.tunnelPart,
          zone.tunnelName,
        );
        this.group.add(chunkGroup);
        this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: false });
        return null;
      }

      this.scenicBuilder.populateMountainChunk(
        chunkGroup,
        this.spline,
        startS,
        CHUNK_LENGTH,
        HIGHWAY_WIDTH,
        index,
        zone.mountainStyle,
        withRestStop,
      );

      if (!withRestStop && this.isAutoRestStopChunk(index + 2)) {
        this.addRestStopAdvanceSign(chunkGroup, startS + 32);
      }

      let createdBay: WorldRestStopBay | null = null;
      if (withRestStop) {
        createdBay = this.scenicBuilder.buildNatureRestStop(
          chunkGroup,
          this.spline,
          startS + CHUNK_LENGTH * 0.5,
          HIGHWAY_WIDTH,
          index,
          customStopName,
        );
        this.restStopBays.set(index, createdBay);
      }

      this.group.add(chunkGroup);
      this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: withRestStop });
      return createdBay;
    }

    // =========================================================================
    // B) ÇOK ŞERİTLİ OTOBAN & ÜST GEÇİT KÖPRÜLERİ (road's pin.jpg + dönüş geçitleri)
    // =========================================================================
    if (zone.biome === 'highway') {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2,
          0,
          0,
          this.scenicBuilder.highwayRoadMat,
          CHUNK_LENGTH / 18,
        ),
      );

      if (zone.feature === 'underpass') {
        this.transitionStructures.addUnderpass(
          chunkGroup,
          this.spline,
          startS,
          CHUNK_LENGTH,
          HIGHWAY_WIDTH,
        );
      } else if (zone.feature === 'roundabout') {
        this.transitionStructures.addRoundabout(
          chunkGroup,
          this.spline,
          startS,
          CHUNK_LENGTH,
          HIGHWAY_WIDTH,
        );
      } else {
        if (zone.feature === 'onramp') {
          this.transitionStructures.addOnRamp(
            chunkGroup,
            this.spline,
            startS,
            CHUNK_LENGTH,
            HIGHWAY_WIDTH,
          );
        }

        const skipRightRail = withRestStop || zone.feature === 'onramp';
        chunkGroup.add(this.buildGuardrail(startS, -1, HIGHWAY_WIDTH / 2 + 0.62));
        if (!skipRightRail) {
          chunkGroup.add(this.buildGuardrail(startS, 1, HIGHWAY_WIDTH / 2 + 0.62));
        }

        // Otoyol çelik korkuluk dikmeleri (her 6 metrede bir)
        this.addGuardrailPosts(chunkGroup, startS, HIGHWAY_WIDTH / 2 + 0.65, skipRightRail);

        this.scenicBuilder.populateHighwayChunk(
          chunkGroup,
          this.spline,
          startS,
          CHUNK_LENGTH,
          HIGHWAY_WIDTH,
          index,
          zone.feature === 'highway_overpass',
          withRestStop,
        );

        // Otoban giriş/dönüş baş üstü tabelası — duvar eklemeden yalnızca çelik gantry!
        if (cycleChunkIdx === 77 || cycleChunkIdx === 156) {
          this.transitionStructures.addHighwayGantry(
            chunkGroup,
            this.spline,
            startS + CHUNK_LENGTH * 0.55,
            HIGHWAY_WIDTH,
            !zone.returningToCity,
          );
        }
      }

      if (!withRestStop && this.isAutoRestStopChunk(index + 2)) {
        this.addRestStopAdvanceSign(chunkGroup, startS + 32);
      }

      let createdBay: WorldRestStopBay | null = null;
      if (withRestStop) {
        createdBay = this.scenicBuilder.buildNatureRestStop(
          chunkGroup,
          this.spline,
          startS + CHUNK_LENGTH * 0.5,
          HIGHWAY_WIDTH,
          index,
          customStopName,
        );
        this.restStopBays.set(index, createdBay);
      }

      this.group.add(chunkGroup);
      this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: withRestStop });
      return createdBay;
    }

    // =========================================================================
    // C) ~5 DAKİKALIK MOR ŞEHİR -> BANLİYÖ -> ÇEVRE YOLU ALT GEÇİDİ -> OTOBAN RAMPASI
    // =========================================================================
    if (zone.feature === 'underpass') {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2,
          0,
          0,
          this.roadMat,
          CHUNK_LENGTH / 18,
        ),
      );
      this.transitionStructures.addUnderpass(chunkGroup, this.spline, startS, CHUNK_LENGTH, HIGHWAY_WIDTH);
      this.group.add(chunkGroup);
      this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: false });
      return null;
    }

    if (zone.feature === 'onramp') {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2,
          0,
          0,
          this.scenicBuilder.highwayRoadMat,
          CHUNK_LENGTH / 18,
        ),
      );
      this.transitionStructures.addOnRamp(chunkGroup, this.spline, startS, CHUNK_LENGTH, HIGHWAY_WIDTH);
      chunkGroup.add(this.buildGuardrail(startS, -1, HIGHWAY_WIDTH / 2 + 0.62));
      this.addGuardrailPosts(chunkGroup, startS, HIGHWAY_WIDTH / 2 + 0.65, true);
      this.scenicBuilder.populateHighwayChunk(
        chunkGroup,
        this.spline,
        startS,
        CHUNK_LENGTH,
        HIGHWAY_WIDTH,
        index,
        false,
        false,
      );
      if (cycleChunkIdx === 73) {
        this.transitionStructures.addHighwayGantry(
          chunkGroup,
          this.spline,
          startS + CHUNK_LENGTH * 0.5,
          HIGHWAY_WIDTH,
          true,
        );
      }
      this.group.add(chunkGroup);
      this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: false });
      return null;
    }

    if (zone.feature === 'roundabout') {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2,
          0,
          0,
          this.roadMat,
          CHUNK_LENGTH / 18,
        ),
      );
      // Kavşak boşlukta yüzmesin: etrafında tam şehir zemini, palmiyeler ve geri çekilmiş şehir blokları!
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          -(HIGHWAY_WIDTH / 2 + 78),
          -(HIGHWAY_WIDTH / 2 + 10.2),
          -0.2,
          -0.06,
          this.groundMat,
          1,
        ),
      );
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          HIGHWAY_WIDTH / 2 + 10.2,
          HIGHWAY_WIDTH / 2 + 78,
          -0.06,
          -0.2,
          this.groundMat,
          1,
        ),
      );
      this.transitionStructures.addRoundabout(chunkGroup, this.spline, startS, CHUNK_LENGTH, HIGHWAY_WIDTH);
      this.cityBuilder.populateChunk(
        chunkGroup,
        this.spline,
        startS,
        CHUNK_LENGTH,
        HIGHWAY_WIDTH,
        index,
        false,
        false,
        Math.max(0.6, zone.cityDensity),
        15.5,
      );
      this.group.add(chunkGroup);
      this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: false });
      return null;
    }

    // Kesintisiz parıldayan deniz & marina sahil şeridi (chunks 21..67: 1.68 km - 5.36 km arası boşluk sıfır!)
    const coastalRight = cycleChunkIdx >= 21 && cycleChunkIdx <= 67;

    // 1. İnce dokulu, belirgin şeritli asfalt yüzeyi
    chunkGroup.add(
      this.buildRibbonMesh(
        startS,
        CHUNK_LENGTH,
        SUBDIVISIONS,
        -HIGHWAY_WIDTH / 2,
        HIGHWAY_WIDTH / 2,
        0,
        0,
        this.roadMat,
        CHUNK_LENGTH / 18,
      ),
    );

    // 2. Kaldırım bordürü + yaya bandı (sol ve sağ)
    chunkGroup.add(
      this.buildRibbonMesh(
        startS,
        CHUNK_LENGTH,
        SUBDIVISIONS,
        -(HIGHWAY_WIDTH / 2 + 0.28),
        -HIGHWAY_WIDTH / 2,
        0.16,
        0.02,
        this.curbMat,
        4,
      ),
    );
    chunkGroup.add(
      this.buildRibbonMesh(
        startS,
        CHUNK_LENGTH,
        SUBDIVISIONS,
        -(HIGHWAY_WIDTH / 2 + 4.6),
        -(HIGHWAY_WIDTH / 2 + 0.28),
        0.16,
        0.16,
        this.sidewalkMat,
        4,
      ),
    );

    if (!withRestStop) {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          HIGHWAY_WIDTH / 2,
          HIGHWAY_WIDTH / 2 + 0.28,
          0.02,
          0.16,
          this.curbMat,
          4,
        ),
      );
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          HIGHWAY_WIDTH / 2 + 0.28,
          HIGHWAY_WIDTH / 2 + (coastalRight ? 2.9 : 4.6),
          0.16,
          0.16,
          this.sidewalkMat,
          4,
        ),
      );
    }

    // 3. Bina altı şehir zemini (daima yol kotunun altında kalır, asla asfalta/kabine taşmaz)
    chunkGroup.add(
      this.buildRibbonMesh(
        startS,
        CHUNK_LENGTH,
        SUBDIVISIONS,
        -(HIGHWAY_WIDTH / 2 + 72),
        -(HIGHWAY_WIDTH / 2 + 4.6),
        -0.22,
        -0.08,
        this.groundMat,
        1,
      ),
    );
    if (!coastalRight) {
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          HIGHWAY_WIDTH / 2 + 4.6,
          HIGHWAY_WIDTH / 2 + 72,
          -0.08,
          -0.22,
          this.groundMat,
          1,
        ),
      );
    }

    // 4. Yol kenarı sürekli çelik korkuluk/bariyer (her iki kenarda, mola cebi açıkken sağ hariç)
    chunkGroup.add(this.buildGuardrail(startS, -1, HIGHWAY_WIDTH / 2 + 0.42));
    if (!withRestStop) {
      chunkGroup.add(this.buildGuardrail(startS, 1, HIGHWAY_WIDTH / 2 + 0.42));
    }

    // 5. Kademeli yoğunluklu InstancedMesh şehir blokları + Marina Sahil Promenadı + Palmiyeler
    this.cityBuilder.populateChunk(
      chunkGroup,
      this.spline,
      startS,
      CHUNK_LENGTH,
      HIGHWAY_WIDTH,
      index,
      withRestStop,
      coastalRight,
      zone.cityDensity,
      0,
    );
    if (coastalRight) {
      // Boşluk yerine parıldayan deniz, ışıklı marina yürüyüş yolu, kafeler, yatlar ve karşı kıyı silüeti!
      this.addWaterfrontMarinaPromenade(chunkGroup, startS, index, withRestStop);
    }
    this.scenicBuilder.populateCityPalms(
      chunkGroup,
      this.spline,
      startS,
      CHUNK_LENGTH,
      HIGHWAY_WIDTH,
      index,
      withRestStop,
      coastalRight,
    );

    // 6. Düzenli sokak lambaları + yol kenarı ağaçlar, bariyer direkleri, dubalar & durak kabini
    this.populateRoadsideFurniture(chunkGroup, startS, index, withRestStop, coastalRight);

    // 2 parça ileride otomatik mola varsa sağ kenara sade "MOLA 150m" ön yön tabelası koy
    if (!withRestStop && this.isAutoRestStopChunk(index + 2)) {
      this.addRestStopAdvanceSign(chunkGroup, startS + 32);
    }

    // 7. Mola cebi
    let createdBay: WorldRestStopBay | null = null;
    if (withRestStop) {
      createdBay = this.buildRestStopOnChunk(chunkGroup, startS + CHUNK_LENGTH * 0.5, index, customStopName);
      this.restStopBays.set(index, createdBay);
    }

    this.group.add(chunkGroup);
    this.chunks.set(index, { index, startS, group: chunkGroup, hasRestStop: withRestStop });
    return createdBay;
  }

  private populateRoadsideFurniture(
    chunkGroup: THREE.Group,
    startS: number,
    chunkIndex: number,
    withRestStop: boolean,
    coastalRight: boolean,
  ): void {
    const dummy = new THREE.Object3D();
    const postMatrices: THREE.Matrix4[] = [];
    const bollardMatrices: THREE.Matrix4[] = [];
    const trunkMatrices: THREE.Matrix4[] = [];
    const canopyMatrices: THREE.Matrix4[] = [];
    const whiteRefMatrices: THREE.Matrix4[] = [];
    const amberRefMatrices: THREE.Matrix4[] = [];
    const lampPoleMatrices: THREE.Matrix4[] = [];
    const lampCollarMatrices: THREE.Matrix4[] = [];
    const lampArmMatrices: THREE.Matrix4[] = [];
    const lampHousingMatrices: THREE.Matrix4[] = [];
    const lampBulbMatrices: THREE.Matrix4[] = [];
    const sculptedLampMatrices: THREE.Matrix4[] = [];
    const lampPoolMatrices: THREE.Matrix4[] = [];

    // A) Korkuluk dikmeleri (her 8 metrede bir) + kenar kedi gözü reflektörleri (InstancedMesh!)
    for (let r = 4; r < CHUNK_LENGTH; r += 8) {
      const sample = this.spline.sampleAt(startS + r);
      for (const side of [-1, 1] as const) {
        if (withRestStop && side === 1) continue;
        const pos = sample.position
          .clone()
          .addScaledVector(sample.right, side * (HIGHWAY_WIDTH / 2 + 0.44));

        dummy.position.set(pos.x, pos.y + 0.44, pos.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postMatrices.push(dummy.matrix.clone());

        if (r % 16 === 4) {
          dummy.position.set(pos.x, pos.y + 0.72, pos.z);
          dummy.rotation.set(0, sample.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          if (side === 1) amberRefMatrices.push(dummy.matrix.clone());
          else whiteRefMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // B) Düzenli aralıklı sokak lambası direkleri (her 26.6 m — tamamen InstancedMesh + paylaşımlı geometri!)
    const lampWorld = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const s = startS + 12 + k * 26.5;
      const sample = this.spline.sampleAt(s);

      for (const side of [-1, 1] as const) {
        if (withRestStop && side === 1) continue;

        const baseX = sample.position.x + sample.right.x * side * (HIGHWAY_WIDTH / 2 + 1.15);
        const baseY = sample.position.y + sample.right.y * side * (HIGHWAY_WIDTH / 2 + 1.15);
        const baseZ = sample.position.z + sample.right.z * side * (HIGHWAY_WIDTH / 2 + 1.15);

        dummy.rotation.order = 'YXZ';
        dummy.scale.set(1, 1, 1);

        const headOff = -side * 2.02;
        lampWorld.set(
          baseX + sample.right.x * headOff,
          baseY + 7.52,
          baseZ + sample.right.z * headOff,
        );

        if (this.sculptedLampPostGeo && this.sculptedLampLensGeo) {
          // Blender kuğu boyunlu kobra başlık sokak lambası (5 yerine 2 InstancedMesh -> %60 daha az draw call!)
          dummy.position.set(baseX, baseY, baseZ);
          dummy.rotation.set(0, sample.yaw + (side === 1 ? Math.PI : 0), 0);
          dummy.updateMatrix();
          sculptedLampMatrices.push(dummy.matrix.clone());
        } else {
          dummy.position.set(baseX, baseY + 3.8, baseZ);
          dummy.rotation.set(0, sample.yaw, 0);
          dummy.updateMatrix();
          lampPoleMatrices.push(dummy.matrix.clone());

          dummy.position.set(baseX, baseY + 0.45, baseZ);
          dummy.updateMatrix();
          lampCollarMatrices.push(dummy.matrix.clone());

          const armOff = -side * 1.05;
          dummy.position.set(
            baseX + sample.right.x * armOff,
            baseY + 7.55,
            baseZ + sample.right.z * armOff,
          );
          dummy.updateMatrix();
          lampArmMatrices.push(dummy.matrix.clone());

          dummy.position.copy(lampWorld);
          dummy.updateMatrix();
          lampHousingMatrices.push(dummy.matrix.clone());

          dummy.position.set(lampWorld.x, baseY + 7.45, lampWorld.z);
          dummy.updateMatrix();
          lampBulbMatrices.push(dummy.matrix.clone());
        }

        const halo = new THREE.Sprite(this.glowSpriteMat);
        halo.position.set(lampWorld.x, baseY + 7.42, lampWorld.z);
        halo.scale.set(2.8, 2.8, 1);
        chunkGroup.add(halo);

        const poolOff = -side * 3.0;
        dummy.position.set(
          baseX + sample.right.x * poolOff,
          baseY + 0.025,
          baseZ + sample.right.z * poolOff,
        );
        dummy.rotation.set(-Math.PI / 2 + sample.slopePitch, sample.yaw, 0);
        dummy.updateMatrix();
        lampPoolMatrices.push(dummy.matrix.clone());
      }
    }

    // C) Kaldırım ağaçları ve duba/sınır direkleri (yolun boş koridor hissini kırar)
    for (let t = 0; t < 4; t++) {
      const s = startS + 6 + t * 20;
      const sample = this.spline.sampleAt(s);

      for (const side of [-1, 1] as const) {
        if (withRestStop && side === 1) continue;

        // Kaldırım kenarı şehir dubaları
        const bPos = sample.position
          .clone()
          .addScaledVector(sample.right, side * (HIGHWAY_WIDTH / 2 + 1.65));
        dummy.position.set(bPos.x, bPos.y + 0.56, bPos.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bollardMatrices.push(dummy.matrix.clone());

        // Cadde ağaçları (sahil tarafında seyrek, bina kenarlarında düzenli)
        if (coastalRight && side === 1 && t % 2 === 1) continue;
        const treeLat = HIGHWAY_WIDTH / 2 + (coastalRight && side === 1 ? 2.1 : 2.85);
        const tPos = sample.position.clone().addScaledVector(sample.right, side * treeLat);

        const hScale = 0.85 + ((chunkIndex + t + (side > 0 ? 1 : 0)) % 3) * 0.22;
        dummy.position.set(tPos.x, tPos.y + 1.35 * hScale, tPos.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.set(1, hScale, 1);
        dummy.updateMatrix();
        trunkMatrices.push(dummy.matrix.clone());

        dummy.position.set(tPos.x, tPos.y + 3.1 * hScale, tPos.z);
        dummy.rotation.set(0, (chunkIndex + t) * 0.9, 0);
        dummy.scale.set(0.95 * hScale, 1.1 * hScale, 0.95 * hScale);
        dummy.updateMatrix();
        canopyMatrices.push(dummy.matrix.clone());
      }
    }

    // D) Her 2 parçada bir kaldırımda modern cam otobüs durağı kabini
    if (!withRestStop && chunkIndex % 2 === 0) {
      const side: -1 | 1 = coastalRight ? -1 : chunkIndex % 4 === 0 ? 1 : -1;
      this.addBusShelter(chunkGroup, startS + 44, side);
    }

    this.addInstancedMesh(chunkGroup, this.postGeo, this.barrierMat, postMatrices);
    this.addInstancedMesh(chunkGroup, this.reflectorGeo, this.reflectorWhiteMat, whiteRefMatrices);
    this.addInstancedMesh(chunkGroup, this.reflectorGeo, this.reflectorAmberMat, amberRefMatrices);
    if (this.sculptedLampPostGeo && this.sculptedLampLensGeo && sculptedLampMatrices.length > 0) {
      this.addInstancedMesh(chunkGroup, this.sculptedLampPostGeo, this.poleMat, sculptedLampMatrices);
      this.addInstancedMesh(chunkGroup, this.sculptedLampLensGeo, this.bulbMat, sculptedLampMatrices);
    } else {
      this.addInstancedMesh(chunkGroup, this.lampPoleGeo, this.poleMat, lampPoleMatrices);
      this.addInstancedMesh(chunkGroup, this.lampCollarGeo, this.poleMat, lampCollarMatrices);
      this.addInstancedMesh(chunkGroup, this.lampArmGeo, this.poleMat, lampArmMatrices);
      this.addInstancedMesh(chunkGroup, this.lampHousingGeo, this.poleMat, lampHousingMatrices);
      this.addInstancedMesh(chunkGroup, this.lampBulbGeo, this.bulbMat, lampBulbMatrices);
    }
    this.addInstancedMesh(chunkGroup, this.lampPoolGeo, this.poolMat, lampPoolMatrices);
    this.addInstancedMesh(chunkGroup, this.bollardGeo, this.bollardMat, bollardMatrices);
    this.addInstancedMesh(chunkGroup, this.trunkGeo, this.trunkMat, trunkMatrices);
    this.addInstancedMesh(chunkGroup, this.canopyGeo, this.foliageMat, canopyMatrices);
  }

  private addBusShelter(chunkGroup: THREE.Group, s: number, side: -1 | 1): void {
    const sample = this.spline.sampleAt(s);
    const shelter = new THREE.Group();
    const pos = sample.position
      .clone()
      .addScaledVector(sample.right, side * (HIGHWAY_WIDTH / 2 + 2.65));
    shelter.position.set(pos.x, pos.y + 0.16, pos.z);
    shelter.rotation.y = sample.yaw;

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 4.2), this.poleMat);
    roof.position.y = 2.45;
    shelter.add(roof);

    const backGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.2, 4.0), this.shelterGlassMat);
    backGlass.position.set(side * 0.65, 1.22, 0);
    shelter.add(backGlass);

    // Kısık sıcak ışıklı şehir pano paneli
    const adBox = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.7, 1.1), this.poleMat);
    adBox.position.set(0, 1.25, 1.95);
    shelter.add(adBox);

    const adPoster = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.55), this.shelterAdMat);
    adPoster.position.set(-side * 0.08, 1.25, 1.95);
    adPoster.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
    shelter.add(adPoster);

    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 2.4), this.curbMat);
    bench.position.set(side * 0.35, 0.52, -0.35);
    shelter.add(bench);

    chunkGroup.add(shelter);
  }

  private addInstancedMesh(
    parent: THREE.Group,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
  ): void {
    if (matrices.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    parent.add(mesh);
  }

  private buildRibbonMesh(
    startS: number,
    length: number,
    steps: number,
    leftOffset: number,
    rightOffset: number,
    yLeftOffset: number,
    yRightOffset: number,
    material: THREE.Material,
    vRepeat: number,
  ): THREE.Mesh {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // 80m chunk sınırlarında tepe/virajlarda ince çizgi (seam) kalmaması için +0.18m temiz bindirme
    const overlapLen = length + 0.18;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const s = startS + t * overlapLen;
      const sample = this.spline.sampleAt(s);

      const pL = sample.position
        .clone()
        .addScaledVector(sample.right, leftOffset)
        .add(new THREE.Vector3(0, yLeftOffset, 0));
      const pR = sample.position
        .clone()
        .addScaledVector(sample.right, rightOffset)
        .add(new THREE.Vector3(0, yRightOffset, 0));

      positions.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
      uvs.push(0, t * vRepeat, 1, t * vRepeat);

      if (i < steps) {
        const row = i * 2;
        indices.push(row, row + 1, row + 2);
        indices.push(row + 1, row + 3, row + 2);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, material);
  }

  private addGuardrailPosts(
    chunkGroup: THREE.Group,
    startS: number,
    absOffset: number,
    skipRight: boolean,
  ): void {
    const dummy = new THREE.Object3D();
    const postMatrices: THREE.Matrix4[] = [];
    for (let r = 3; r < CHUNK_LENGTH; r += 6) {
      const sample = this.spline.sampleAt(startS + r);
      for (const side of [-1, 1] as const) {
        if (skipRight && side === 1) continue;
        const pos = sample.position.clone().addScaledVector(sample.right, side * absOffset);
        dummy.position.set(pos.x, pos.y + 0.38, pos.z);
        dummy.rotation.set(0, sample.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postMatrices.push(dummy.matrix.clone());
      }
    }
    this.addInstancedMesh(chunkGroup, this.postGeo, this.barrierMat, postMatrices);
  }

  private buildGuardrail(startS: number, side: -1 | 1, absOffset: number): THREE.Mesh {
    const offset = side * absOffset;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= SUBDIVISIONS; i++) {
      const s = startS + (i / SUBDIVISIONS) * CHUNK_LENGTH;
      const sample = this.spline.sampleAt(s);
      const base = sample.position.clone().addScaledVector(sample.right, offset);

      // İnce modern W-profil otoyol/cadde korkuluğu (duvar gibi durmaz, arkasındaki derinliği gösterir)
      positions.push(base.x, base.y + 0.5, base.z);
      positions.push(base.x, base.y + 0.72, base.z);

      if (i < SUBDIVISIONS) {
        const r = i * 2;
        indices.push(r, r + 1, r + 2, r + 1, r + 3, r + 2);
        indices.push(r, r + 2, r + 1, r + 1, r + 2, r + 3);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, this.barrierMat);
  }

  /**
   * Düzenli olmamakla birlikte yaklaşık ~2 dakikalık sürüş aralıklarıyla (11–16 parça / ~900–1300m)
   * organik mola noktası yerleşimi belirler.
   */
  private isAutoRestStopChunk(idx: number): boolean {
    if (idx < 11) return false;
    // Kavşak, battı-çıktı, üst geçit ve rampa parçalarında mola cebi açma
    if (this.director.getChunkFeature(idx) !== 'none') return false;

    const block = Math.floor(idx / 16);
    const jitter = (block * 5 + 3) % 4; // ~1.3–1.6 km (~1.5-2.5 dk) organik mola aralıkları
    const target = block * 16 + 11 + jitter;
    return idx === target;
  }

  private addRestStopAdvanceSign(chunkGroup: THREE.Group, s: number): void {
    const sample = this.spline.sampleAt(s);
    const signGroup = new THREE.Group();
    const pos = sample.position
      .clone()
      .addScaledVector(sample.right, HIGHWAY_WIDTH / 2 + 1.9);
    signGroup.position.copy(pos);
    signGroup.rotation.y = sample.yaw;

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 3.1, 8), this.poleMat);
    post.position.y = 1.55;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.85, 0.06),
      new THREE.MeshBasicMaterial({ map: this.advanceSignTex }),
    );
    board.position.set(0, 2.95, 0);
    signGroup.add(post, board);
    chunkGroup.add(signGroup);
  }

  private buildRestStopOnChunk(
    chunkGroup: THREE.Group,
    centerS: number,
    index: number,
    customName?: string,
  ): WorldRestStopBay {
    const names = [
      'Körfez Seyir & Kahve',
      'Ayaz Petrol & Mola',
      'Kuzey Yıldızı Dinlenme Tesisi',
      'Bulvar Gece İstasyonu',
    ];
    const name = customName || names[index % names.length];
    const sample = this.spline.sampleAt(centerS);

    const station = new THREE.Group();
    station.position.copy(sample.position);
    station.rotation.y = sample.yaw;

    const bayX = HIGHWAY_WIDTH / 2;

    // 1. Spline eğimine ve yüksekliğine birebir uyan park cebi asfalt şeridi (rampada asla kesilmez/taşmaz)
    const bayMat = new THREE.MeshStandardMaterial({ color: 0x242832, roughness: 0.72, metalness: 0.1 });
    const bayRibbon = this.buildRibbonMesh(
      centerS - 32,
      64,
      16,
      bayX - 0.15,
      bayX + 13.5,
      -0.01,
      -0.02,
      bayMat,
      3.5,
    );
    chunkGroup.add(bayRibbon);

    // İstasyon yapılarını yerel yol eğimine nazikçe hizala
    station.rotation.order = 'YXZ';
    station.rotation.x = sample.slopePitch;

    // Giriş/çıkış yönlendirme zemin ışıkları (yumuşak kehribar kılavuz noktaları)
    const guideMat = new THREE.MeshBasicMaterial({ color: 0xf5c87a });
    for (const gz of [-24, -16, 16, 24]) {
      const gSample = this.spline.sampleAt(centerS - gz);
      const gPos = gSample.position.clone().addScaledVector(gSample.right, bayX + 0.65);
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.35), guideMat);
      dot.position.set(gPos.x, gPos.y + 0.03, gPos.z);
      dot.rotation.y = gSample.yaw;
      chunkGroup.add(dot);
    }

    // 2. Sade & modern koyu çelik + sıcak ahşap tavanlı benzinlik kanopisi
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x1e232d,
      roughness: 0.48,
      metalness: 0.42,
    });
    const warmWoodMat = new THREE.MeshStandardMaterial({
      color: 0x523420,
      roughness: 0.65,
      metalness: 0.08,
    });
    const downlightMat = new THREE.MeshBasicMaterial({ color: 0xffe8c2 });

    const canopyTop = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.52, 16.5), steelMat);
    canopyTop.position.set(bayX + 5.6, 4.75, 0);
    station.add(canopyTop);

    const canopyCeiling = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.06, 16.0), warmWoodMat);
    canopyCeiling.position.set(bayX + 5.6, 4.46, 0);
    station.add(canopyCeiling);

    // Kanopi ön yüzünde sade ışıklı "MOLA · KAHVE · 24/7" tabelası
    const fasciaSign = new THREE.Mesh(
      new THREE.PlaneGeometry(14.5, 0.44),
      new THREE.MeshBasicMaterial({ map: this.restStopSignTex }),
    );
    fasciaSign.position.set(bayX + 2.18, 4.75, 0);
    fasciaSign.rotation.y = -Math.PI / 2;
    station.add(fasciaSign);

    // Gömme tavan LED panelleri (sert neon yerine sakin sıcak istasyon ışığı)
    for (const lz of [-4.8, 0, 4.8]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.2), downlightMat);
      panel.rotation.x = Math.PI / 2;
      panel.position.set(bayX + 5.6, 4.42, lz);
      station.add(panel);
    }

    // Kanopi kolonları + 2 adet yakıt pompası adası
    const islandMat = new THREE.MeshStandardMaterial({ color: 0x353b47, roughness: 0.8 });
    const pumpBodyMat = new THREE.MeshStandardMaterial({ color: 0x181c24, roughness: 0.45, metalness: 0.35 });
    const lcdMat = new THREE.MeshBasicMaterial({ color: 0x93c5fd });

    for (const pz of [-4.6, 4.6]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.36, 4.45, 0.36), steelMat);
      col.position.set(bayX + 5.6, 2.22, pz);
      station.add(col);

      const island = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 3.6), islandMat);
      island.position.set(bayX + 5.6, 0.1, pz);
      station.add(island);

      const pump = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.55, 0.82), pumpBodyMat);
      pump.position.set(bayX + 5.6, 0.94, pz + (pz < 0 ? 1.05 : -1.05));
      station.add(pump);

      const lcd = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.22), lcdMat);
      lcd.position.set(bayX + 5.25, 1.28, pz + (pz < 0 ? 1.05 : -1.05));
      lcd.rotation.y = -Math.PI / 2;
      station.add(lcd);
    }

    // 3. Arka tarafta cam cepheli sıcak gece kahve / market kulübesi
    const kiosk = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.4, 11.5), steelMat);
    kiosk.position.set(bayX + 11.6, 1.72, 0);
    station.add(kiosk);

    const kioskGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(9.6, 2.2),
      new THREE.MeshBasicMaterial({ color: 0x9e7a52 }),
    );
    kioskGlass.position.set(bayX + 9.68, 1.65, 0);
    kioskGlass.rotation.y = -Math.PI / 2;
    station.add(kioskGlass);

    // Kiosk cam dikmeleri
    for (const mz of [-3.2, 0, 3.2]) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.25, 0.08), steelMat);
      mullion.position.set(bayX + 9.66, 1.65, mz);
      station.add(mullion);
    }

    // İstasyon içi yumuşak sıcak karşılama ışığı (tek hafif PointLight)
    const bayLight = new THREE.PointLight(0xffdfb0, 18, 30, 1.6);
    bayLight.position.set(bayX + 5.8, 3.9, 0);
    station.add(bayLight);

    chunkGroup.add(station);

    return {
      s: centerS,
      name,
      position: sample.position.clone().addScaledVector(sample.right, bayX + 3.5),
      right: sample.right.clone(),
    };
  }

  private createRestStopFasciaTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#181c24';
    ctx.fillRect(0, 0, 512, 64);
    ctx.fillStyle = '#d4c3a3';
    ctx.fillRect(0, 54, 512, 4);
    ctx.fillStyle = '#f5efe4';
    ctx.font = '600 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MOLA  ·  KAHVE  ·  YAKIT  ·  24/7', 256, 38);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createAdvanceRestSignTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#152238';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#d4c3a3';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 244, 116);
    ctx.fillStyle = '#f8f4ec';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MOLA ALANI', 128, 56);
    ctx.fillStyle = '#d4c3a3';
    ctx.font = '600 24px system-ui, sans-serif';
    ctx.fillText('150 m  ↗', 128, 96);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createAsphaltTextures(): {
    albedo: THREE.CanvasTexture;
    roughness: THREE.CanvasTexture;
    bump: THREE.CanvasTexture;
  } {
    const w = 1024;
    const h = 1024;

    const aCanvas = document.createElement('canvas');
    aCanvas.width = w;
    aCanvas.height = h;
    const aCtx = aCanvas.getContext('2d')!;

    const rCanvas = document.createElement('canvas');
    rCanvas.width = w;
    rCanvas.height = h;
    const rCtx = rCanvas.getContext('2d')!;

    const bCanvas = document.createElement('canvas');
    bCanvas.width = w;
    bCanvas.height = h;
    const bCtx = bCanvas.getContext('2d')!;

    // Dengeli gece asfalt tabanı
    aCtx.fillStyle = '#252932';
    aCtx.fillRect(0, 0, w, h);
    // Doğal mat-nemli pürüzlülük (sert ayna parlaklığı yok)
    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, w, h);

    // 3 şerit boyunca ince tekerlek izleri
    for (const lx of [w * 0.19, w * 0.5, w * 0.81]) {
      for (const wo of [-48, 48]) {
        const gA = aCtx.createLinearGradient(lx + wo - 34, 0, lx + wo + 34, 0);
        gA.addColorStop(0, 'rgba(14,16,22,0)');
        gA.addColorStop(0.5, 'rgba(12,14,20,0.3)');
        gA.addColorStop(1, 'rgba(14,16,22,0)');
        aCtx.fillStyle = gA;
        aCtx.fillRect(lx + wo - 34, 0, 68, h);

        const gR = rCtx.createLinearGradient(lx + wo - 36, 0, lx + wo + 36, 0);
        gR.addColorStop(0, 'rgba(55,55,55,0)');
        gR.addColorStop(0.5, 'rgba(55,55,55,0.45)');
        gR.addColorStop(1, 'rgba(55,55,55,0)');
        rCtx.fillStyle = gR;
        rCtx.fillRect(lx + wo - 36, 0, 72, h);
      }
    }

    // İnce asfalt agrega granül dokusu + kabartma
    for (let i = 0; i < 32000; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const bright = Math.random() > 0.5;
      aCtx.fillStyle = bright ? 'rgba(255,255,255,0.048)' : 'rgba(0,0,0,0.09)';
      aCtx.fillRect(x, y, 2, 2);
      bCtx.fillStyle = bright ? 'rgba(225,225,225,0.24)' : 'rgba(35,35,35,0.24)';
      bCtx.fillRect(x, y, 2, 2);
    }

    // İnce yatay asfalt genleşme derzi / yama çizgileri
    aCtx.strokeStyle = 'rgba(12, 14, 18, 0.35)';
    aCtx.lineWidth = 2;
    for (const sy of [210, 680]) {
      aCtx.beginPath();
      aCtx.moveTo(40, sy);
      aCtx.bezierCurveTo(w * 0.35, sy + 6, w * 0.65, sy - 5, w - 40, sy + 2);
      aCtx.stroke();
    }

    // Belirgin sürekli sağ & sol kenar çizgileri
    aCtx.fillStyle = 'rgba(241, 245, 249, 0.94)';
    aCtx.fillRect(22, 0, 14, h);
    aCtx.fillRect(w - 36, 0, 14, h);

    // 3 şerit arası net beyaz kesikli şerit çizgileri
    aCtx.fillStyle = 'rgba(248, 250, 252, 0.96)';
    for (const dx of [w * 0.345, w * 0.655]) {
      for (let y = 32; y < h; y += 256) {
        aCtx.fillRect(dx - 6, y, 12, 128);
      }
    }

    const setup = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
      const t = new THREE.CanvasTexture(canvas);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = 8;
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };

    return {
      albedo: setup(aCanvas, true),
      roughness: setup(rCanvas, false),
      bump: setup(bCanvas, false),
    };
  }

  private createSoftRoadPoolTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(255, 224, 178, 0.85)');
    g.addColorStop(0.45, 'rgba(255, 214, 160, 0.32)');
    g.addColorStop(1, 'rgba(255, 214, 160, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBusShelterPosterTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 192;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 192);
    g.addColorStop(0, '#1e293b');
    g.addColorStop(1, '#3b2d26');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 192);
    ctx.fillStyle = 'rgba(248, 240, 224, 0.65)';
    ctx.fillRect(18, 28, 92, 6);
    ctx.fillStyle = 'rgba(212, 195, 163, 0.45)';
    ctx.fillRect(18, 44, 64, 4);
    ctx.fillRect(18, 138, 92, 26);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRadialGlowTexture(colorHex: string): THREE.CanvasTexture {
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

  /**
   * Sahil tarafında boşluk oluşmasını tamamen ortadan kaldıran parıldayan deniz,
   * ışıklı Marina Yürüyüş Yolu, sahil kafeleri, iskele & yatlar ve karşı kıyı ışıklı silüeti.
   */
  private addWaterfrontMarinaPromenade(
    chunkGroup: THREE.Group,
    startS: number,
    chunkIndex: number,
    withRestStop: boolean,
  ): void {
    const halfW = HIGHWAY_WIDTH / 2;
    const promenadeMat = new THREE.MeshStandardMaterial({ color: 0x2c2a34, roughness: 0.85 });
    const seawallMat = new THREE.MeshStandardMaterial({ color: 0x3b3d4a, roughness: 0.9 });
    const cafeGlassMat = new THREE.MeshBasicMaterial({ color: 0xffd29d });
    const yachtHullMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35 });
    const mastLightMat = new THREE.MeshBasicMaterial({ color: 0xfde68a });
    const bayTowerMat = new THREE.MeshStandardMaterial({ color: 0x1b1d2e, roughness: 0.72 });
    const bayWindowTex = this.createBayTowerWindowTexture();
    const bayGlowWarm = new THREE.MeshBasicMaterial({ map: bayWindowTex, color: 0xffe4b5 });
    const bayGlowViolet = new THREE.MeshBasicMaterial({ map: bayWindowTex, color: 0xd8b4fe });
    const islandMat = new THREE.MeshStandardMaterial({ color: 0x1e2236, roughness: 0.94 });

    if (!withRestStop) {
      // 1. Taş sahil gezinti platformu + rıhtım duvarı (boşluk yerine şık sahil bandı)
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          halfW + 2.8,
          halfW + 12.2,
          0.12,
          0.04,
          promenadeMat,
          4,
        ),
      );
      chunkGroup.add(
        this.buildRibbonMesh(
          startS,
          CHUNK_LENGTH,
          SUBDIVISIONS,
          halfW + 12.2,
          halfW + 13.6,
          0.04,
          -3.6,
          seawallMat,
          2,
        ),
      );

      // 2. Sahil yürüyüş yolu boyunca sıcak ışıklı rıhtım lambaları
      for (let k = 0; k < 4; k++) {
        const s = startS + 10 + k * 20;
        const sp = this.spline.sampleAt(s);
        const bollardPos = sp.position.clone().addScaledVector(sp.right, halfW + 11.4);
        const lamp = new THREE.Group();
        lamp.position.copy(bollardPos);
        lamp.rotation.y = sp.yaw;

        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.35, 6), this.poleMat);
        post.position.y = 0.68;
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), this.bulbMat);
        globe.position.y = 1.42;
        lamp.add(post, globe);
        chunkGroup.add(lamp);
      }

      // 3. Sahil kenarında sıcak ışıklı butik kafe/pavilyon (her 2 parçada bir ferah sahil dokusu)
      if (chunkIndex % 2 === 0) {
        const midSample = this.spline.sampleAt(startS + 38);
        const cafe = new THREE.Group();
        const cafePos = midSample.position.clone().addScaledVector(midSample.right, halfW + 7.1);
        cafe.position.copy(cafePos);
        cafe.rotation.y = midSample.yaw;

        const cafeBody = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 12.5), this.poleMat);
        cafeBody.position.y = 1.65;
        const cafeRoof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.25, 13.5), seawallMat);
        cafeRoof.position.y = 3.35;
        const cafeWin = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 2.0), cafeGlassMat);
        cafeWin.position.set(-2.12, 1.55, 0);
        cafeWin.rotation.y = -Math.PI / 2;
        cafe.add(cafeBody, cafeRoof, cafeWin);
        chunkGroup.add(cafe);
      }
    }

    // 4. Körfeze uzanan ahşap marina iskelesi + su üstünde demirli ışıklı yatlar (mola cebi yanında bile görünür!)
    const pierSample = this.spline.sampleAt(startS + (chunkIndex % 2 === 0 ? 18 : 58));
    const seaY = Math.min(1.6, pierSample.position.y - 2.25);
    const pier = new THREE.Group();
    const pierPos = pierSample.position.clone().addScaledVector(pierSample.right, halfW + (withRestStop ? 24 : 18.5));
    pier.position.set(pierPos.x, seaY + 0.25, pierPos.z);
    pier.rotation.y = pierSample.yaw;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(16, 0.28, 3.2), this.trunkMat);
    pier.add(deck);

    for (const yz of [-3.6, 3.6]) {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(9.2, 1.25, 2.7), yachtHullMat);
      hull.position.set(4.8, 0.35, yz);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.0, 2.0), cafeGlassMat);
      cabin.position.set(4.0, 1.35, yz);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 7.0, 6), this.poleMat);
      mast.position.set(5.4, 3.9, yz);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), mastLightMat);
      beacon.position.set(5.4, 7.45, yz);
      pier.add(hull, cabin, mast, beacon);
    }
    chunkGroup.add(pier);

    // 5. Körfezin karşı yakasında ışıklı sahil silüeti, adacık & deniz feneri (sağa bakınca sıfır boşluk!)
    const baySample = this.spline.sampleAt(startS + 40);
    const bayGroup = new THREE.Group();
    const bayPos = baySample.position.clone().addScaledVector(baySample.right, halfW + 118);
    bayGroup.position.set(bayPos.x, seaY, bayPos.z);
    bayGroup.rotation.y = baySample.yaw;

    // Karşı kıyı kara kütlesi / yarımada
    const headland = new THREE.Mesh(new THREE.BoxGeometry(46, 5.5, 76), islandMat);
    headland.position.set(22, 1.8, 0);
    bayGroup.add(headland);

    // Karşı kıyıda ışıklı sahil binaları ve sıcak/eflatun pencere şeritleri
    for (let b = 0; b < 4; b++) {
      const bz = -27 + b * 18;
      const bh = 14 + ((chunkIndex * 7 + b * 11) % 24);
      const bw = 11 + ((chunkIndex + b) % 4) * 2.2;
      const bx = 8 + (b % 2) * 14;
      const bldg = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 12.5), bayTowerMat);
      bldg.position.set(bx, 3.2 + bh * 0.5, bz);
      bayGroup.add(bldg);

      const glowStrip = new THREE.Mesh(
        new THREE.PlaneGeometry(9.2, bh * 0.68),
        b % 3 === 0 ? bayGlowViolet : bayGlowWarm,
      );
      glowStrip.position.set(bx - bw * 0.51, 3.8 + bh * 0.5, bz);
      glowStrip.rotation.y = -Math.PI / 2;
      bayGroup.add(glowStrip);
    }

    // Her 4 sahil parçasında körfez ucunda ikonik ışıklı deniz feneri
    if (chunkIndex % 4 === 1) {
      const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.9, 18, 10), yachtHullMat);
      lhTower.position.set(-12, 9.0, 0);
      const lhLantern = new THREE.Mesh(new THREE.SphereGeometry(1.15, 10, 8), mastLightMat);
      lhLantern.position.set(-12, 18.6, 0);
      bayGroup.add(lhTower, lhLantern);
    }

    chunkGroup.add(bayGroup);
  }

  private createTwilightSeaTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    const g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#131d3a');
    g.addColorStop(0.5, '#251e4a');
    g.addColorStop(1, '#152242');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);

    // Mor-pembe alacakaranlık & sıcak sahil ışığı dalga parıltıları
    for (let i = 0; i < 420; i++) {
      const x = (i * 97) % 512;
      const y = (i * 43) % 512;
      const w = 16 + (i % 34);
      ctx.fillStyle =
        i % 4 === 0
          ? 'rgba(244, 180, 255, 0.22)'
          : i % 4 === 1
            ? 'rgba(255, 214, 156, 0.16)'
            : 'rgba(147, 197, 253, 0.15)';
      ctx.fillRect(x, y, w, 2);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(28, 28);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBayTowerWindowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#171929';
    ctx.fillRect(0, 0, 128, 256);

    for (let y = 10; y < 246; y += 14) {
      for (let x = 8; x < 120; x += 14) {
        const hash = ((x * 31 + y * 17) ^ 0x5a) % 10;
        if (hash < 6) {
          ctx.fillStyle = hash < 2 ? 'rgba(255, 232, 185, 0.92)' : 'rgba(224, 212, 255, 0.58)';
          ctx.fillRect(x, y, 8, 7);
        }
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createOrganicSidewalkCanopyGeo(): THREE.BufferGeometry {
    const geo = new THREE.IcosahedronGeometry(1.38, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const bump = 0.84 + Math.sin(x * 2.2 + z * 1.7) * 0.16 + Math.cos(y * 2.5) * 0.1;
      pos.setXYZ(i, x * bump, y * bump * 0.88, z * bump);
    }
    geo.computeVertexNormals();
    geo.userData.shared = true;
    return geo;
  }

  private disposeChunk(chunk: WorldChunk): void {
    this.group.remove(chunk.group);
    chunk.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        // Paylaşımlı geometriyi koru ama her chunk'ın kendi GPU instanceMatrix tamponunu serbest bırak!
        obj.dispose();
      } else if (obj instanceof THREE.Mesh && obj.geometry) {
        if (!obj.geometry.userData?.shared) {
          obj.geometry.dispose();
        }
      } else if (obj instanceof THREE.LineSegments && obj.geometry) {
        obj.geometry.dispose();
      }
    });
  }
}

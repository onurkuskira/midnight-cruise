import * as THREE from 'three';
import type { RoadSpline } from './RoadSpline.ts';
import type { MountainSubStyle, TunnelPart } from './RouteDirector.ts';
import type { WorldRestStopBay } from './WorldBuilder.ts';

/**
 * Şehir Palmiyeleri + Çok Şeritli Orman Otobanı (road's pin.jpg) +
 * Ormanlık Yamaçlar, Taş İstinat Duvarları & Dağ Geçitleri (indir 15, indir 16, Road.jpg):
 * - Yüksek FPS için tamamen InstancedMesh + paylaşımlı hafif geometriler + CanvasTexture
 * - Yol kenarında zeminler daima -0.04m..-0.18m kotunda bağlanarak ground clipping riskini sıfırlar.
 */
export class ScenicNatureBuilder {
  public readonly highwayRoadMat: THREE.MeshStandardMaterial;
  public readonly mountainRoadMat: THREE.MeshStandardMaterial;

  private readonly meadowMat: THREE.MeshStandardMaterial;
  private readonly stoneWallMat: THREE.MeshStandardMaterial;
  private readonly cliffRockMat: THREE.MeshStandardMaterial;
  private readonly mountainPeakMat: THREE.MeshStandardMaterial;
  private readonly pineDarkMat: THREE.MeshStandardMaterial;
  private readonly pineMidMat: THREE.MeshStandardMaterial;
  private readonly autumnFoliageMat: THREE.MeshStandardMaterial;
  private readonly woodTrunkMat: THREE.MeshStandardMaterial;
  private readonly palmTrunkMat: THREE.MeshStandardMaterial;
  private readonly palmFrondMat: THREE.MeshStandardMaterial;
  private readonly fenceWoodMat: THREE.MeshStandardMaterial;
  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly steelMat: THREE.MeshStandardMaterial;
  private readonly warmWindowMat: THREE.MeshBasicMaterial;
  private readonly tunnelWallMat: THREE.MeshStandardMaterial;
  private readonly tunnelLightMat: THREE.MeshBasicMaterial;
  private readonly tunnelExitMat: THREE.MeshBasicMaterial;
  private readonly tunnelBeaconMat: THREE.MeshBasicMaterial;
  private readonly alpineLakeMat: THREE.MeshStandardMaterial;
  private readonly distantPeakMat: THREE.MeshStandardMaterial;
  private readonly valleyLightMat: THREE.MeshBasicMaterial;
  private readonly valleyBodyMat: THREE.MeshStandardMaterial;
  private readonly tunnelSignCache = new Map<string, THREE.MeshBasicMaterial>();
  private readonly highwaySignMat: THREE.MeshBasicMaterial;
  private readonly cautionSignMat: THREE.MeshBasicMaterial;
  private readonly lodgeFasciaTex: THREE.CanvasTexture;

  // Paylaşımlı InstancedMesh geometrileri (shared=true -> disposeChunk silmez; Blender env_props.glb yüklenince güncellenir)
  private readonly pineTrunkGeo: THREE.CylinderGeometry;
  private pineConeLowGeo: THREE.BufferGeometry;
  private pineConeTopGeo: THREE.BufferGeometry;
  private broadCrownGeo: THREE.BufferGeometry;
  private readonly peakGeo: THREE.BufferGeometry;
  private readonly cliffBlockGeo: THREE.DodecahedronGeometry;
  private readonly palmTrunkGeo: THREE.CylinderGeometry;
  private palmCrownGeo: THREE.BufferGeometry;
  private readonly fencePostGeo: THREE.CylinderGeometry;
  private readonly unitBoxGeo: THREE.BoxGeometry;

  constructor() {
    this.highwayRoadMat = new THREE.MeshStandardMaterial({
      map: this.createExpresswayAsphaltTexture(),
      roughness: 0.62,
      metalness: 0.1,
    });

    this.mountainRoadMat = new THREE.MeshStandardMaterial({
      map: this.createMountainAsphaltTexture(),
      roughness: 0.7,
      metalness: 0.08,
    });

    this.meadowMat = new THREE.MeshStandardMaterial({
      map: this.createMeadowGrassTexture(),
      roughness: 0.94,
      metalness: 0.02,
    });

    this.stoneWallMat = new THREE.MeshStandardMaterial({
      map: this.createStoneWallTexture(),
      roughness: 0.92,
      metalness: 0.04,
    });

    this.cliffRockMat = new THREE.MeshStandardMaterial({
      color: 0x383a4a,
      roughness: 0.96,
      metalness: 0.02,
    });

    this.mountainPeakMat = new THREE.MeshStandardMaterial({
      color: 0x262445,
      roughness: 0.98,
      metalness: 0.0,
    });

    this.pineDarkMat = new THREE.MeshStandardMaterial({ color: 0x15232d, roughness: 0.96 });
    this.pineMidMat = new THREE.MeshStandardMaterial({ color: 0x1d2f3a, roughness: 0.95 });
    this.autumnFoliageMat = new THREE.MeshStandardMaterial({ color: 0x5c3c4c, roughness: 0.95 });
    this.woodTrunkMat = new THREE.MeshStandardMaterial({ color: 0x2e2324, roughness: 0.96 });

    this.palmTrunkMat = new THREE.MeshStandardMaterial({
      map: this.createPalmBarkTexture(),
      roughness: 0.92,
    });
    this.palmFrondMat = new THREE.MeshStandardMaterial({
      color: 0x1b302d,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });

    this.fenceWoodMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.92 });
    this.concreteMat = new THREE.MeshStandardMaterial({ color: 0x626772, roughness: 0.88 });
    this.steelMat = new THREE.MeshStandardMaterial({ color: 0x4b5362, roughness: 0.5, metalness: 0.55 });
    this.warmWindowMat = new THREE.MeshBasicMaterial({ color: 0xffd99e });
    this.tunnelWallMat = new THREE.MeshStandardMaterial({
      map: this.createMountainTunnelWallTexture(),
      roughness: 0.78,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    this.tunnelLightMat = new THREE.MeshBasicMaterial({ color: 0xffe4b5 });
    this.tunnelExitMat = new THREE.MeshBasicMaterial({ map: this.createEmergencyExitSignTexture() });
    this.tunnelBeaconMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    this.alpineLakeMat = new THREE.MeshStandardMaterial({
      map: this.createAlpineWaterTexture(),
      color: 0x3b4d7a,
      emissive: 0x1e2242,
      emissiveIntensity: 0.45,
      roughness: 0.18,
      metalness: 0.68,
    });
    this.distantPeakMat = new THREE.MeshStandardMaterial({
      color: 0x1d1c3a,
      roughness: 0.98,
      metalness: 0.0,
    });
    this.valleyLightMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
    this.valleyBodyMat = new THREE.MeshStandardMaterial({ color: 0x222030, roughness: 0.9 });

    this.highwaySignMat = new THREE.MeshBasicMaterial({
      map: this.createHighwaySignTexture('ORMAN & DAĞ YOLU', 'KUZEY OTOBANI  ↗', '#14532d'),
    });
    this.cautionSignMat = new THREE.MeshBasicMaterial({
      map: this.createHighwaySignTexture('VİRAJLI DAĞ YOLU', 'SAKİN SÜRÜŞ · 70', '#c2410c'),
    });
    this.lodgeFasciaTex = this.createAlpineRestFasciaTexture();

    this.pineTrunkGeo = this.markShared(new THREE.CylinderGeometry(0.13, 0.22, 3.6, 6));
    this.pineConeLowGeo = this.markShared(this.createTieredPineGeometry(2.25, 6.0));
    this.pineConeTopGeo = this.markShared(this.createTieredPineGeometry(1.5, 4.8));
    this.broadCrownGeo = this.markShared(this.createOrganicFoliageClusterGeometry());
    this.peakGeo = this.markShared(this.createOrganicMountainRidgeGeometry());
    this.cliffBlockGeo = this.markShared(new THREE.DodecahedronGeometry(1.0, 0));
    this.palmTrunkGeo = this.markShared(new THREE.CylinderGeometry(0.14, 0.24, 1.0, 8));
    this.palmCrownGeo = this.markShared(this.createPalmFrondCrownGeometry());
    this.fencePostGeo = this.markShared(new THREE.CylinderGeometry(0.06, 0.075, 1.15, 6));
    this.unitBoxGeo = this.markShared(new THREE.BoxGeometry(1, 1, 1));
  }

  /**
   * Blender 5.3.0 env_props.glb içinden çıkarılan gerçek 3B palmiye, çam ve yapraklı ağaç
   * geometrilerini sıfır ekstra draw call ile mevcut InstancedMesh hattına bağlar.
   */
  applyBlenderProps(
    palmCrownGeo: THREE.BufferGeometry | null,
    pineTierGeo: THREE.BufferGeometry | null,
    broadCanopyGeo: THREE.BufferGeometry | null,
  ): void {
    if (palmCrownGeo) {
      this.palmCrownGeo = this.markShared(palmCrownGeo.clone());
    }
    if (pineTierGeo) {
      const low = pineTierGeo.clone();
      low.translate(0, -3.0, 0);
      this.pineConeLowGeo = this.markShared(low);

      const top = pineTierGeo.clone();
      top.translate(0, -3.0, 0);
      top.scale(0.74, 0.8, 0.74);
      this.pineConeTopGeo = this.markShared(top);
    }
    if (broadCanopyGeo) {
      const broad = broadCanopyGeo.clone();
      broad.scale(1.42, 1.42, 1.42);
      this.broadCrownGeo = this.markShared(broad);
    }
  }

  /**
   * Şehir/sahil bulvarlarına referans görsellerdeki gibi yüksek palmiye kümeleri ekler (InstancedMesh).
   */
  populateCityPalms(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    _chunkLen: number,
    roadWidth: number,
    chunkIndex: number,
    withRestStop: boolean,
    coastalRight: boolean,
  ): void {
    const halfW = roadWidth / 2;
    const dummy = new THREE.Object3D();
    const trunkMats: THREE.Matrix4[] = [];
    const crownMats: THREE.Matrix4[] = [];
    const crownUpperMats: THREE.Matrix4[] = [];

    for (let i = 0; i < 4; i++) {
      const s = startS + 9 + i * 20;
      const sp = spline.sampleAt(s);

      for (const side of [-1, 1] as const) {
        if (withRestStop && side === 1) continue;
        // Kıyı tarafında özellikle görkemli uzun palmiyeler (indir 17 & 18)
        const lat = halfW + (coastalRight && side === 1 ? 2.25 : 3.25);
        const pos = sp.position.clone().addScaledVector(sp.right, side * lat);

        const h = 8.4 + this.hash01(chunkIndex * 29 + i * 11 + (side > 0 ? 5 : 2)) * 4.4;
        const lean = side * 0.045;

        dummy.position.set(pos.x, pos.y + h * 0.5 + 0.14, pos.z);
        dummy.rotation.set(0, sp.yaw, lean);
        dummy.scale.set(1, h, 1);
        dummy.updateMatrix();
        trunkMats.push(dummy.matrix.clone());

        // Çift katmanlı yayvan palmiye yaprak tacı (gerçekçi kavisli palmiye yaprakları)
        const topX = pos.x - Math.sin(lean) * h * 0.45 * Math.cos(sp.yaw);
        const topZ = pos.z + Math.sin(lean) * h * 0.45 * Math.sin(sp.yaw);

        dummy.position.set(topX, pos.y + h + 0.05, topZ);
        dummy.rotation.set(0, sp.yaw + i * 0.7, 0);
        dummy.scale.set(1.05, 1.05, 1.05);
        dummy.updateMatrix();
        crownMats.push(dummy.matrix.clone());

        dummy.position.set(topX, pos.y + h + 0.28, topZ);
        dummy.rotation.set(0, sp.yaw + i * 0.7 + Math.PI / 9, 0);
        dummy.scale.set(0.78, 0.85, 0.78);
        dummy.updateMatrix();
        crownUpperMats.push(dummy.matrix.clone());
      }
    }

    this.addInstanced(chunkGroup, this.palmTrunkGeo, this.palmTrunkMat, trunkMats);
    this.addInstanced(chunkGroup, this.palmCrownGeo, this.palmFrondMat, crownMats);
    this.addInstanced(chunkGroup, this.palmCrownGeo, this.palmFrondMat, crownUpperMats);
  }

  /**
   * Çok Şeritli Orman Otobanı (road's pin.jpg):
   * Geniş yeşil/sonbahar orman yamaçları, çelik bariyerler, otoyol tabelaları ve enine beton üst geçit köprüsü.
   */
  populateHighwayChunk(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
    chunkIndex: number,
    withOverpassBridge: boolean,
    withRestStop: boolean,
  ): void {
    const halfW = roadWidth / 2;

    // 1. İki yanda ormanlık yamaç zeminleri (yol kenarına -0.05m ile kusursuz bağlanır)
    chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, -1, halfW, 1.0));
    chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, 1, halfW, withRestStop ? 0.2 : 1.0));

    // 2. Yoğun çam + sonbahar orman ağaçları + iki katmanlı dağ silüetleri (sıfır yol taşması)
    this.populateForestInstanced(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, {
      densityPerSide: 16,
      minLat: halfW + 6.5,
      maxLat: halfW + 48,
      skipRightNear: withRestStop,
      includePeaks: true,
    });

    // 2b. Otoyol vadisinde parıldayan uzak kasaba/villa ışıkları (boşluk yerine derin gece manzarası)
    this.addDistantValleyLights(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, -1);
    if (!withRestStop) {
      this.addDistantValleyLights(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, 1);
    }

    // 3. Otoyol yön / uyarı tabelaları (road's pin.jpg'deki turuncu/yeşil kenar tabelaları)
    if (!withRestStop && chunkIndex % 3 === 1) {
      const side: -1 | 1 = chunkIndex % 2 === 0 ? -1 : 1;
      this.addRoadsideSign(
        chunkGroup,
        spline,
        startS + 34,
        halfW,
        side,
        chunkIndex % 6 === 1 ? this.cautionSignMat : this.highwaySignMat,
      );
    }

    // 4. Enine geçen beton otoyol üst geçit köprüsü (road's pin.jpg!)
    if (withOverpassBridge) {
      this.addCrossingHighwayOverpass(chunkGroup, spline, startS + chunkLen * 0.5, roadWidth);
    }
  }

  /**
   * Ormanlık Yamaçlar, Taş İstinat Duvarı & Dağ Geçidi (indir 15, indir 16, Road.jpg):
   */
  populateMountainChunk(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
    chunkIndex: number,
    style: MountainSubStyle,
    withRestStop: boolean,
  ): void {
    const halfW = roadWidth / 2;

    if (style === 'cliff' && !withRestStop) {
      // --- Road.jpg: Sağda el örmesi taş istinat duvarı + kayalık yamaç, solda vadi & korkuluk ---
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, -1, halfW, -0.45)); // Vadiye eğimli sol taraf
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, 1, halfW + 1.2, 2.2)); // Yükselen sağ dağ yamacı

      // Sağ kenarda yol boyunca taş istinat duvarı (y: -0.4 -> +4.8 m)
      chunkGroup.add(
        this.buildVerticalWall(spline, startS, chunkLen, 16, halfW + 0.72, -0.45, 4.85, this.stoneWallMat),
      );
      // Taş duvar üst kapağı
      chunkGroup.add(
        this.buildSimpleRibbon(
          spline,
          startS,
          chunkLen,
          16,
          halfW + 0.72,
          halfW + 2.2,
          4.85,
          5.0,
          this.cliffRockMat,
        ),
      );

      // Taş duvar üstünde yükselen kayalık uçurum blokları (Road.jpg & indir 16)
      this.populateCliffRocks(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, 1);

      // Sol vadi tarafında rustik korkuluk + aşağı vadide parıldayan Alp gölü & dağ kulübeleri + uzak zirveler
      this.addRusticFenceLine(chunkGroup, spline, startS, chunkLen, halfW, -1);
      this.addAlpineLakeVista(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, -1);
      this.populateForestInstanced(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, {
        densityPerSide: 14,
        minLat: halfW + 6.5,
        maxLat: halfW + 52,
        skipRightNear: true,
        includePeaks: true,
      });
    } else if (style === 'valley') {
      // --- Alp Vadisi: Çayırlar, ahşap çitler, sıcak ışıklı alp kulübeleri, sol göl manzarası ve uzak zirveler ---
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, -1, halfW, -0.35));
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, 1, halfW, withRestStop ? 0.1 : 0.65));

      this.addRusticFenceLine(chunkGroup, spline, startS, chunkLen, halfW, -1);
      if (!withRestStop) {
        this.addRusticFenceLine(chunkGroup, spline, startS, chunkLen, halfW, 1);
      }

      this.addAlpineLakeVista(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, -1);
      this.populateCliffRocks(chunkGroup, spline, startS, chunkLen, halfW + 12, chunkIndex, 1);
      this.populateForestInstanced(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, {
        densityPerSide: 14,
        minLat: halfW + 9.5,
        maxLat: halfW + 58,
        skipRightNear: withRestStop,
        includePeaks: true,
      });

      // Her 2 parçada bir çayırda sıcak ışıklı ahşap dağ kulübesi + uzak vadi ışıkları
      if (!withRestStop && chunkIndex % 2 === 1) {
        this.addAlpineChalet(chunkGroup, spline, startS + 38, halfW, 1);
      }
      this.addDistantValleyLights(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, -1);
    } else {
      // --- Orman Yolu: Virajlı orman yolu, iki yanda rustik ahşap çit, sık çam/orman tepeleri ve kulübeler ---
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, -1, halfW, 0.7));
      chunkGroup.add(this.buildSlopedTerrainFlank(spline, startS, chunkLen, 1, halfW, withRestStop ? 0.15 : 0.7));

      this.addRusticFenceLine(chunkGroup, spline, startS, chunkLen, halfW, -1);
      if (!withRestStop) {
        this.addRusticFenceLine(chunkGroup, spline, startS, chunkLen, halfW, 1);
      }

      this.populateForestInstanced(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, {
        densityPerSide: 17,
        minLat: halfW + 5.5,
        maxLat: halfW + 52,
        skipRightNear: withRestStop,
        includePeaks: true,
      });

      if (!withRestStop && chunkIndex % 3 === 1) {
        this.addAlpineChalet(chunkGroup, spline, startS + 44, halfW, -1);
      }
    }
  }

  /**
   * Dağın içinden geçen, spline'ı birebir takip eden kemerli ışıklı Dağ Tüneli (240m):
   * - Geniş kemerli beton/seramik tünel tavanı (16.9m genişlik x 6.9m yükseklik -> sıfır çarpışma/clipping)
   * - Sıcak kehribar tavan LED şeritleri, yeşil ACİL ÇIKIŞ işaretleri, yürüyüş bordürleri
   * - Giriş/çıkışta görkemli beton portal + ışıklı tünel tabelası + tünelin ÜSTÜNÜ örten kayalık dağ kütlesi
   */
  buildMountainTunnelChunk(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
    chunkIndex: number,
    part: TunnelPart,
    tunnelName: string,
  ): void {
    const halfW = roadWidth / 2;
    const archRadiusX = halfW + 1.55; // 8.45 m -> toplam 16.9 m ferah açıklık
    const wallStraightH = 2.55;
    const archCrownH = 6.95; // tavan zirvesi asfaltın 6.95m üstünde
    const lengthSteps = 16;
    const profileSegs = 12;

    // 1. Spline'ı kusursuz takip eden kemerli tünel iç kabuğu
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= lengthSteps; i++) {
      const t = i / lengthSteps;
      const s = startS + t * chunkLen;
      const sp = spline.sampleAt(s);

      // Profil noktaları: sol alt duvar (-1.4m derinliğe kadar mühürlü) -> kemer üstü -> sağ alt duvar
      for (let j = 0; j <= profileSegs; j++) {
        let localX = 0;
        let localY = 0;
        if (j === 0) {
          localX = -archRadiusX;
          localY = -1.4;
        } else if (j === profileSegs) {
          localX = archRadiusX;
          localY = -1.4;
        } else {
          const arcT = (j - 1) / (profileSegs - 2); // 0 (sol omuz) -> 1 (sağ omuz)
          const angle = Math.PI * (1 - arcT); // PI -> 0
          localX = Math.cos(angle) * archRadiusX;
          localY = wallStraightH + Math.sin(angle) * (archCrownH - wallStraightH);
        }

        const p = sp.position.clone().addScaledVector(sp.right, localX);
        positions.push(p.x, p.y + localY, p.z);
        uvs.push(j / profileSegs, t * 5.0);
      }

      if (i < lengthSteps) {
        const stride = profileSegs + 1;
        const r0 = i * stride;
        const r1 = (i + 1) * stride;
        for (let j = 0; j < profileSegs; j++) {
          indices.push(r0 + j, r1 + j, r0 + j + 1, r0 + j + 1, r1 + j, r1 + j + 1);
        }
      }
    }

    const vaultGeo = new THREE.BufferGeometry();
    vaultGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    vaultGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    vaultGeo.setIndex(indices);
    vaultGeo.computeVertexNormals();
    this.sanitizeNormals(vaultGeo);
    chunkGroup.add(new THREE.Mesh(vaultGeo, this.tunnelWallMat));

    // 2. Tamamen kapalı, boşluksuz beton servis kaldırımları (düşey bordür duvarı + üst yürüme tabliyesi)
    // Kaldırım kenarı asfaltın -0.08m içine ve dış kenarı duvarın +0.25m içine gömülür -> altından ASLA dışarısı gözükmez!
    const curbInner = halfW - 0.08;
    const curbOuter = archRadiusX + 0.25;
    const curbH = 0.40;
    for (const side of [-1, 1] as const) {
      // Düşey kapalı bordür yüzeyi (-0.45m'den +0.40m'ye tam kapalı)
      chunkGroup.add(
        this.buildVerticalWall(spline, startS, chunkLen, 16, side * curbInner, -0.45, curbH, this.concreteMat),
      );
      // Üst yatay kaldırım yüzeyi (bordür kenarından tünel duvarının içine kadar tam kapalı)
      const leftEdge = side < 0 ? -curbOuter : curbInner;
      const rightEdge = side < 0 ? -curbInner : curbOuter;
      chunkGroup.add(
        this.buildSimpleRibbon(spline, startS, chunkLen, 16, leftEdge, rightEdge, curbH, curbH, this.concreteMat),
      );
    }

    // 3. Tünel içi 3B beton kemer kaburgaları, metal kasalı sıcak tavan LED'leri, bordür reflektörleri ve ACİL ÇIKIŞ levhası
    const lightHousingGeo = new THREE.BoxGeometry(2.95, 0.22, 4.1);
    const lightBarGeo = new THREE.BoxGeometry(2.55, 0.10, 3.7);
    const exitFrameGeo = new THREE.BoxGeometry(0.18, 0.72, 1.56);
    const exitFaceGeo = new THREE.PlaneGeometry(1.42, 0.58);
    const curbLampGeo = new THREE.BoxGeometry(0.08, 0.11, 0.36);
    const archRibGeo = new THREE.TorusGeometry(archRadiusX - 0.14, 0.20, 6, 18, Math.PI);

    for (let off = 8; off < chunkLen; off += 16) {
      const sp = spline.sampleAt(startS + off);
      const fixture = new THREE.Group();
      fixture.position.copy(sp.position);
      fixture.rotation.order = 'YXZ';
      fixture.rotation.y = sp.yaw;
      fixture.rotation.x = sp.slopePitch;

      // Mimari 3B yapısal beton kemer kaburgası (tünele gerçek derinlik ve ritim katar)
      const rib = new THREE.Mesh(archRibGeo, this.concreteMat);
      rib.position.set(0, wallStraightH, 0);
      rib.scale.set(1.0, (archCrownH - wallStraightH) / (archRadiusX - 0.14), 1.0);
      fixture.add(rib);

      // Koyu metal armatür kasası + sıcak kehribar LED ışık çubuğu
      const housing = new THREE.Mesh(lightHousingGeo, this.steelMat);
      housing.position.set(0, archCrownH - 0.24, 0);
      fixture.add(housing);

      const bar = new THREE.Mesh(lightBarGeo, this.tunnelLightMat);
      bar.position.set(0, archCrownH - 0.36, 0);
      fixture.add(bar);

      // İki yanda duvar + bordür kılavuz kedi gözü ışıkları
      for (const side of [-1, 1] as const) {
        const wallGuide = new THREE.Mesh(curbLampGeo, this.tunnelBeaconMat);
        wallGuide.position.set(side * (archRadiusX - 0.14), 1.25, 0);
        fixture.add(wallGuide);

        const curbMarker = new THREE.Mesh(curbLampGeo, this.tunnelLightMat);
        curbMarker.position.set(side * (curbInner - 0.03), 0.24, 0);
        fixture.add(curbMarker);
      }

      // Her 32m'de bir yumuşak sıcak PointLight (kokpit ve kaput doğal parlar)
      if (off === 24 || off === 56) {
        const pt = new THREE.PointLight(0xffdca8, 15, 36, 1.5);
        pt.position.set(0, archCrownH - 0.85, 0);
        fixture.add(pt);
      }

      // Sağ duvarda koyu kasalı, gerçekçi okunaklı "ACİL ÇIKIŞ ➔" levhası
      if (off === 40) {
        const frame = new THREE.Mesh(exitFrameGeo, this.steelMat);
        frame.position.set(archRadiusX - 0.14, 2.35, 0);
        fixture.add(frame);

        const exitFace = new THREE.Mesh(exitFaceGeo, this.tunnelExitMat);
        exitFace.position.set(archRadiusX - 0.24, 2.35, 0);
        exitFace.rotation.y = -Math.PI / 2;
        fixture.add(exitFace);
      }

      chunkGroup.add(fixture);
    }

    // 4. Tünelin ÜSTÜNÜ ve DIŞ YANLARINI örten dev kayalık dağ kütlesi (asla tünel boşluğuna girmez!)
    const dummy = new THREE.Object3D();
    const rockMats: THREE.Matrix4[] = [];
    const pineTrunkMats: THREE.Matrix4[] = [];
    const pineCrownMats: THREE.Matrix4[] = [];

    for (let i = 0; i < 6; i++) {
      const s = startS + 6 + i * (chunkLen / 6);
      const sp = spline.sampleAt(s);
      const h1 = this.hash01(chunkIndex * 41 + i * 17);

      // Tünel tavanının ÜSTÜNDE (y >= +11.8m) kayalık dağ örtüsü
      dummy.position.set(sp.position.x, sp.position.y + 13.8 + h1 * 4.5, sp.position.z);
      dummy.rotation.set(h1 * 0.2, sp.yaw + i * 0.5, 0);
      dummy.scale.set(17.5 + h1 * 5.0, 6.2 + h1 * 3.5, 14.0);
      dummy.updateMatrix();
      rockMats.push(dummy.matrix.clone());

      // Tünelin iki dış yanında kayalık dağ omuzları (|lat| >= archRadiusX + 11.5m -> iç boşluğa asla değmez)
      for (const side of [-1, 1] as const) {
        const sidePos = sp.position.clone().addScaledVector(sp.right, side * (archRadiusX + 13.5 + h1 * 4));
        dummy.position.set(sidePos.x, sp.position.y + 7.5 + h1 * 4, sidePos.z);
        dummy.rotation.set(0.2, sp.yaw + side, 0.15);
        dummy.scale.set(10.5, 11.5 + h1 * 5, 12.5);
        dummy.updateMatrix();
        rockMats.push(dummy.matrix.clone());

        // Dağ sırtının tepesinde çam ağaçları (portalın üstünden bakınca gerçek ormanlı dağ!)
        const ridgePos = sp.position.clone().addScaledVector(sp.right, side * (6 + h1 * 12));
        const treeY = sp.position.y + 16.5 + h1 * 3.2;
        dummy.position.set(ridgePos.x, treeY + 1.8, ridgePos.z);
        dummy.rotation.set(0, h1 * 6.28, 0);
        dummy.scale.set(1.2, 1.2, 1.2);
        dummy.updateMatrix();
        pineTrunkMats.push(dummy.matrix.clone());

        dummy.position.set(ridgePos.x, treeY + 5.2, ridgePos.z);
        dummy.scale.set(1.3, 1.35, 1.3);
        dummy.updateMatrix();
        pineCrownMats.push(dummy.matrix.clone());
      }
    }

    this.addInstanced(chunkGroup, this.cliffBlockGeo, this.cliffRockMat, rockMats);
    this.addInstanced(chunkGroup, this.pineTrunkGeo, this.woodTrunkMat, pineTrunkMats);
    this.addInstanced(chunkGroup, this.pineConeLowGeo, this.pineDarkMat, pineCrownMats);

    // 5. Giriş veya Çıkış Beton Portalı + Işıklı Tünel Adı Tabelası
    if (part === 'entry' || part === 'exit') {
      const portalS = part === 'entry' ? startS + 1.2 : startS + chunkLen - 1.2;
      const psp = spline.sampleAt(portalS);
      const portal = new THREE.Group();
      portal.position.copy(psp.position);
      portal.rotation.order = 'YXZ';
      portal.rotation.y = psp.yaw;
      portal.rotation.x = psp.slopePitch;

      // Sağ ve sol ağır beton portal sütunları
      for (const side of [-1, 1] as const) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(3.4, archCrownH + 2.6, 3.2), this.concreteMat);
        pillar.position.set(side * (archRadiusX + 1.65), (archCrownH + 2.6) * 0.5 - 0.4, 0);
        portal.add(pillar);
      }

      // Üst beton alın kirişi
      const lintel = new THREE.Mesh(new THREE.BoxGeometry((archRadiusX + 3.4) * 2, 2.8, 3.4), this.concreteMat);
      lintel.position.set(0, archCrownH + 1.15, 0);
      portal.add(lintel);

      // Işıklı tünel portal tabelası (girişte sürücüye dönük)
      const signMat = this.getTunnelPortalSignMat(tunnelName);
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 0.22), signMat);
      signBoard.position.set(0, archCrownH + 1.15, part === 'entry' ? 1.82 : -1.82);
      if (part === 'exit') signBoard.rotation.y = Math.PI;
      portal.add(signBoard);

      // Portal kehribar uyarı lambaları
      for (const bx of [-5.4, 5.4]) {
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), this.tunnelBeaconMat);
        beacon.position.set(bx, archCrownH + 1.15, part === 'entry' ? 1.85 : -1.85);
        portal.add(beacon);
      }

      chunkGroup.add(portal);
    }

    // Tünel girişi/çıkışı dışında kalan dış yamaçlara uzak dağ silüetleri ekle (sıfır yol taşması)
    this.populateForestInstanced(chunkGroup, spline, startS, chunkLen, halfW, chunkIndex, {
      densityPerSide: 6,
      minLat: halfW + 24,
      maxLat: halfW + 62,
      skipRightNear: true,
      includePeaks: true,
    });
  }

  /**
   * Otoban / Orman / Dağ bölümündeki ~2 dakikalık mola noktası (ahşap & taş dağ mola istasyonu).
   */
  buildNatureRestStop(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    centerS: number,
    roadWidth: number,
    index: number,
    customName?: string,
  ): WorldRestStopBay {
    const names = [
      'Çamlıbel Orman Molası',
      'Alp Geçidi Kahve & Yakıt',
      'Kuzey Vadi Dinlenme Tesisi',
      'Zirve Seyir & İstasyon',
    ];
    const name = customName || names[index % names.length];
    const sample = spline.sampleAt(centerS);
    const bayX = roadWidth / 2;

    const bayMat = new THREE.MeshStandardMaterial({ color: 0x2f333b, roughness: 0.78 });
    chunkGroup.add(this.buildSimpleRibbon(spline, centerS - 34, 68, 16, bayX - 0.1, bayX + 14.5, -0.015, -0.04, bayMat));

    const station = new THREE.Group();
    station.position.copy(sample.position);
    station.rotation.order = 'YXZ';
    station.rotation.y = sample.yaw;
    station.rotation.x = sample.slopePitch;

    const timberMat = new THREE.MeshStandardMaterial({ color: 0x4c3527, roughness: 0.82 });
    const slateMat = new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 0.65 });

    // Ahşap & koyu arduvaz benzinlik kanopisi
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.52, 16.0), slateMat);
    canopy.position.set(bayX + 5.8, 4.65, 0);
    station.add(canopy);

    const fascia = new THREE.Mesh(
      new THREE.PlaneGeometry(14.2, 0.44),
      new THREE.MeshBasicMaterial({ map: this.lodgeFasciaTex }),
    );
    fascia.position.set(bayX + 2.48, 4.65, 0);
    fascia.rotation.y = -Math.PI / 2;
    station.add(fascia);

    for (const pz of [-4.6, 4.6]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.38, 4.4, 0.38), timberMat);
      col.position.set(bayX + 5.8, 2.2, pz);
      station.add(col);

      const pump = new THREE.Mesh(new THREE.BoxGeometry(0.66, 1.55, 0.76), slateMat);
      pump.position.set(bayX + 5.8, 0.82, pz + (pz < 0 ? 1.05 : -1.05));
      station.add(pump);
    }

    // Taş-ahşap sıcak ışıklı dağ kahvesi kulübesi
    const lodge = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.6, 12.6), timberMat);
    lodge.position.set(bayX + 11.8, 1.8, 0);
    station.add(lodge);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(7.6, 2.1, 4), slateMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(0.65, 1, 1.45);
    roof.position.set(bayX + 11.8, 4.6, 0);
    station.add(roof);

    const win = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 1.85), this.warmWindowMat);
    win.position.set(bayX + 9.48, 1.75, 0);
    win.rotation.y = -Math.PI / 2;
    station.add(win);

    const light = new THREE.PointLight(0xffdca8, 18, 30, 1.6);
    light.position.set(bayX + 5.8, 3.9, 0);
    station.add(light);

    chunkGroup.add(station);

    return {
      s: centerS,
      name,
      position: sample.position.clone().addScaledVector(sample.right, bayX + 3.5),
      right: sample.right.clone(),
    };
  }

  private addCrossingHighwayOverpass(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    midS: number,
    roadWidth: number,
  ): void {
    const sp = spline.sampleAt(midS);
    const bridge = new THREE.Group();
    bridge.position.copy(sp.position);
    bridge.rotation.order = 'YXZ';
    bridge.rotation.y = sp.yaw;
    bridge.rotation.x = sp.slopePitch;

    const clearance = 6.2;
    const span = roadWidth + 28;

    const deck = new THREE.Mesh(new THREE.BoxGeometry(span, 1.25, 7.6), this.concreteMat);
    deck.position.set(0, clearance + 0.62, 0);
    bridge.add(deck);

    for (const rz of [-3.6, 3.6]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(span, 0.95, 0.34), this.concreteMat);
      rail.position.set(0, clearance + 1.68, rz);
      bridge.add(rail);
    }

    // İki yanda sağlam köprü ayakları
    for (const px of [-(roadWidth / 2 + 2.2), roadWidth / 2 + 2.2]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.15, clearance + 2.5, 5.2), this.concreteMat);
      pier.position.set(px, (clearance - 1.5) * 0.5, 0);
      bridge.add(pier);
    }

    chunkGroup.add(bridge);
  }

  private addRoadsideSign(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    s: number,
    halfW: number,
    side: -1 | 1,
    mat: THREE.Material,
  ): void {
    const sp = spline.sampleAt(s);
    const pos = sp.position.clone().addScaledVector(sp.right, side * (halfW + 2.4));
    const g = new THREE.Group();
    g.position.set(pos.x, pos.y, pos.z);
    g.rotation.y = sp.yaw;

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.8, 6), this.steelMat);
    post.position.y = 1.4;
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.05, 0.06), mat);
    board.position.y = 2.65;
    g.add(post, board);
    chunkGroup.add(g);
  }

  private addRusticFenceLine(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    halfW: number,
    side: -1 | 1,
  ): void {
    const lat = side * (halfW + 1.45);
    const dummy = new THREE.Object3D();
    const postMats: THREE.Matrix4[] = [];

    for (let off = 4; off < chunkLen; off += 6) {
      const sp = spline.sampleAt(startS + off);
      const p = sp.position.clone().addScaledVector(sp.right, lat);
      dummy.position.set(p.x, p.y + 0.5, p.z);
      dummy.rotation.set(0, sp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postMats.push(dummy.matrix.clone());
    }
    this.addInstanced(chunkGroup, this.fencePostGeo, this.fenceWoodMat, postMats);

    // İki yatay ahşap korkuluk kirişi (indir 15 & Road.jpg!)
    for (const ry of [0.58, 0.92]) {
      chunkGroup.add(
        this.buildVerticalWall(spline, startS, chunkLen, 16, lat, ry - 0.05, ry + 0.05, this.fenceWoodMat),
      );
    }
  }

  private addAlpineChalet(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    s: number,
    halfW: number,
    side: -1 | 1,
  ): void {
    const sp = spline.sampleAt(s);
    const pos = sp.position.clone().addScaledVector(sp.right, side * (halfW + 14.5));
    const g = new THREE.Group();
    g.position.set(pos.x, pos.y + 0.3, pos.z);
    g.rotation.y = sp.yaw + (side > 0 ? -0.25 : 0.25);

    const body = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.2, 5.2), this.woodTrunkMat);
    body.position.y = 1.6;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.2, 4), this.cliffRockMat);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.15, 1, 0.92);
    roof.position.y = 4.25;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), this.warmWindowMat);
    win.position.set(-side * 3.43, 1.7, 0);
    win.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;

    g.add(body, roof, win);
    chunkGroup.add(g);
  }

  private populateCliffRocks(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    baseOffset: number,
    chunkIndex: number,
    side: -1 | 1,
  ): void {
    const dummy = new THREE.Object3D();
    const matrices: THREE.Matrix4[] = [];

    for (let i = 0; i < 8; i++) {
      const h1 = this.hash01(chunkIndex * 43 + i * 17 + 3);
      const h2 = this.hash01(chunkIndex * 61 + i * 29 + 7);
      const s = startS + (i / 8) * chunkLen + h1 * 4;
      const sp = spline.sampleAt(s);
      const rockRadius = 4.2 + h2 * 4.5;
      // Kaya blokları taş istinat duvarının ve yolun daima güvenli gerisinde kalır
      const lat = side * (baseOffset + rockRadius + 6.5 + h2 * 10);
      const p = sp.position.clone().addScaledVector(sp.right, lat);

      if (!this.isClearOfRoadSpline(spline, p.x, p.z, s, rockRadius + 8.5)) {
        continue;
      }

      const scaleY = 6.0 + h1 * 12;
      dummy.position.set(p.x, sp.position.y + 4.4 + scaleY * 0.42, p.z);
      dummy.rotation.set(h1 * 0.5, h2 * 6.28, h1 * 0.4);
      dummy.scale.set(rockRadius, scaleY, rockRadius * 1.05);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }

    this.addInstanced(chunkGroup, this.cliffBlockGeo, this.cliffRockMat, matrices);
  }

  private populateForestInstanced(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    halfW: number,
    chunkIndex: number,
    opts: {
      densityPerSide: number;
      minLat: number;
      maxLat: number;
      skipRightNear: boolean;
      includePeaks: boolean;
    },
  ): void {
    const dummy = new THREE.Object3D();
    const trunkMats: THREE.Matrix4[] = [];
    const pineDarkMats: THREE.Matrix4[] = [];
    const pineTopMats: THREE.Matrix4[] = [];
    const autumnMats: THREE.Matrix4[] = [];
    const peakMats: THREE.Matrix4[] = [];
    const distantPeakMats: THREE.Matrix4[] = [];

    for (const side of [-1, 1] as const) {
      for (let i = 0; i < opts.densityPerSide; i++) {
        const h1 = this.hash01(chunkIndex * 73 + i * 19 + (side > 0 ? 11 : 3));
        const h2 = this.hash01(chunkIndex * 97 + i * 31 + (side > 0 ? 5 : 17));
        const h3 = this.hash01(chunkIndex * 113 + i * 41 + 2);

        const minL = opts.skipRightNear && side === 1 ? halfW + 22 : opts.minLat;
        const lat = minL + h2 * Math.max(8, opts.maxLat - minL);
        const s = startS + h1 * chunkLen;
        const sp = spline.sampleAt(s);
        const p = sp.position.clone().addScaledVector(sp.right, side * lat);

        // Viraj içlerinde ağacın yol şeridine taşmasını kesin olarak engelle (±640m spline taraması)
        if (!this.isClearOfRoadSpline(spline, p.x, p.z, s, halfW + 5.5)) {
          continue;
        }

        const slopeLift = Math.max(-1.2, Math.min(6.5, (lat - halfW - 10) * 0.065));
        const yBase = sp.position.y + slopeLift - 0.55;
        const sc = 0.85 + h3 * 0.95;

        dummy.position.set(p.x, yBase + 1.8 * sc, p.z);
        dummy.rotation.set(0, h1 * 6.28, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        trunkMats.push(dummy.matrix.clone());

        if (i % 5 === 0) {
          // Sonbahar altın/kızıl yapraklı ağaçlar (road's pin.jpg & indir 16.jpg!)
          dummy.position.set(p.x, yBase + 5.2 * sc, p.z);
          dummy.scale.set(sc * 1.15, sc * 1.2, sc * 1.15);
          dummy.updateMatrix();
          autumnMats.push(dummy.matrix.clone());
        } else {
          // Çift katmanlı uzun çam/köknar ağacı
          dummy.position.set(p.x, yBase + 4.8 * sc, p.z);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          pineDarkMats.push(dummy.matrix.clone());

          dummy.position.set(p.x, yBase + 8.1 * sc, p.z);
          dummy.scale.set(sc * 0.92, sc * 0.95, sc * 0.92);
          dummy.updateMatrix();
          pineTopMats.push(dummy.matrix.clone());
        }
      }

      // Uzak dağ silüetleri — gerçek max etek yarıçapı (peakR * 1.44) + halfW + 46m güvenlik koridoruyla
      // ±640m spline boyunca kontrol edilir -> herhangi bir dağın yola taşması matematiksel olarak İMKANSIZ!
      if (opts.includePeaks) {
        // Katman 1: Orta mesafe mor-eflatun dağ sırtları
        for (let m = 0; m < 2; m++) {
          const hm1 = this.hash01(chunkIndex * 59 + m * 23 + (side > 0 ? 7 : 2));
          const hm2 = this.hash01(chunkIndex * 83 + m * 37 + 9);
          const s = startS + hm1 * chunkLen;
          const sp = spline.sampleAt(s);
          const peakR = 46 + hm2 * 26; // 46..72 m temel yarıçap
          const trueFootprintR = peakR * 1.44; // ridgeProfile uzamasını tam kapsar!
          const peakH = 26 + hm1 * 28;
          const lat = trueFootprintR + halfW + 48 + hm2 * 48;
          const p = sp.position.clone().addScaledVector(sp.right, side * lat);

          if (!this.isClearOfRoadSpline(spline, p.x, p.z, s, trueFootprintR + halfW + 38)) {
            continue;
          }

          dummy.position.set(p.x, sp.position.y - 12, p.z);
          dummy.rotation.set(0, hm2 * 6.28, 0);
          dummy.scale.set(peakR, peakH, peakR);
          dummy.updateMatrix();
          peakMats.push(dummy.matrix.clone());
        }

        // Katman 2: Ufukta yükselen heybetli uzak Alp zirveleri (zengin derinlik & manzara)
        const hd1 = this.hash01(chunkIndex * 107 + (side > 0 ? 13 : 4));
        const hd2 = this.hash01(chunkIndex * 131 + (side > 0 ? 19 : 8));
        const sD = startS + hd1 * chunkLen;
        const spD = spline.sampleAt(sD);
        const farR = 72 + hd2 * 38;
        const farTrueR = farR * 1.44;
        const farH = 54 + hd1 * 46;
        const farLat = farTrueR + halfW + 125 + hd2 * 70;
        const pD = spD.position.clone().addScaledVector(spD.right, side * farLat);

        if (this.isClearOfRoadSpline(spline, pD.x, pD.z, sD, farTrueR + halfW + 52)) {
          dummy.position.set(pD.x, spD.position.y - 16, pD.z);
          dummy.rotation.set(0, hd2 * 6.28, 0);
          dummy.scale.set(farR, farH, farR);
          dummy.updateMatrix();
          distantPeakMats.push(dummy.matrix.clone());
        }
      }
    }

    this.addInstanced(chunkGroup, this.pineTrunkGeo, this.woodTrunkMat, trunkMats);
    this.addInstanced(chunkGroup, this.pineConeLowGeo, this.pineDarkMat, pineDarkMats);
    this.addInstanced(chunkGroup, this.pineConeTopGeo, this.pineMidMat, pineTopMats);
    this.addInstanced(chunkGroup, this.broadCrownGeo, this.autumnFoliageMat, autumnMats);
    this.addInstanced(chunkGroup, this.peakGeo, this.mountainPeakMat, peakMats);
    this.addInstanced(chunkGroup, this.peakGeo, this.distantPeakMat, distantPeakMats);
  }

  /**
   * Yol kenarına daima negatif (-0.06m) bağlanan, her köşe noktasında ±640m spline taramasıyla
   * en yakın yol yüksekliğinin altında kalan (sıfır yol taşması garantili) doğal orman/dağ zemini.
   */
  private buildSlopedTerrainFlank(
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    side: -1 | 1,
    halfW: number,
    slopeFactor: number,
  ): THREE.Mesh {
    const lengthSteps = 12;
    const absOffsets = [halfW - 0.04, halfW + 2.5, halfW + 8.0, halfW + 18.0, halfW + 34.0, halfW + 60.0];
    const cols = absOffsets.length;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= lengthSteps; i++) {
      const t = i / lengthSteps;
      const s = startS + t * chunkLen;
      const sp = spline.sampleAt(s);

      for (let c = 0; c < cols; c++) {
        const lat = side * absOffsets[c];
        const d = Math.max(0, absOffsets[c] - halfW);
        let yOff = -0.06;
        if (c === 1) {
          yOff = -0.22;
        } else if (c === 2) {
          yOff = -0.58;
        } else {
          const wave = Math.sin(s * 0.0042 + side * 1.4) * 1.1 + Math.cos(s * 0.0019) * 1.4;
          const clampedSlope = Math.max(-0.45, Math.min(0.68, slopeFactor));
          yOff = -0.58 + Math.min(5.2, (d - 8.0) * 0.052 * clampedSlope) + wave * (c / cols);
        }
        const p = sp.position.clone().addScaledVector(sp.right, lat);
        let worldY = sp.position.y + yOff;

        // Kesin yol taşması koruması: HER arazi köşesi yakındaki herhangi bir yol segmentine
        // yaklaşırsa o yolun kotunun kesinlikle -1.0m altına bastırılır!
        if (c >= 1) {
          const near = this.getNearestRoadInfo(spline, p.x, p.z, s);
          const safeMargin = halfW + 9.5;
          if (near.minDist < safeMargin) {
            const safeCeiling = Math.min(sp.position.y, near.nearestRoadY) - (c === 1 ? 0.22 : 1.05);
            worldY = Math.min(worldY, safeCeiling);
          } else if (near.minDist < safeMargin + 14) {
            const blend = (near.minDist - safeMargin) / 14;
            const safeCeiling = Math.min(sp.position.y, near.nearestRoadY) - 0.85;
            worldY = safeCeiling + (worldY - safeCeiling) * blend;
          }
        }

        positions.push(p.x, worldY, p.z);
        uvs.push(absOffsets[c] * 0.05, s * 0.05);
      }

      if (i < lengthSteps) {
        const r0 = i * cols;
        const r1 = (i + 1) * cols;
        for (let c = 0; c < cols - 1; c++) {
          if (side > 0) {
            indices.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
          } else {
            indices.push(r0 + c, r1 + c, r0 + c + 1, r0 + c + 1, r1 + c, r1 + c + 1);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    this.sanitizeNormals(geo);
    return new THREE.Mesh(geo, this.meadowMat);
  }

  private getNearestRoadInfo(
    spline: RoadSpline,
    x: number,
    z: number,
    centerS: number,
  ): { minDist: number; nearestRoadY: number } {
    let minDist = Infinity;
    let nearestRoadY = 0;
    const minS = Math.max(0, centerS - 640);
    const maxS = centerS + 640;
    for (let s = minS; s <= maxS; s += 12) {
      const p = spline.sampleAt(s).position;
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < minDist) {
        minDist = d;
        nearestRoadY = p.y;
      }
    }
    return { minDist, nearestRoadY };
  }

  private isClearOfRoadSpline(
    spline: RoadSpline,
    x: number,
    z: number,
    centerS: number,
    minClearance: number,
  ): boolean {
    return this.getNearestRoadInfo(spline, x, z, centerS).minDist >= minClearance;
  }

  /**
   * Dağ geçidi & Alp vadisi tarafında aşağı vadide parıldayan alacakaranlık gölü ve ışıklı göl evleri.
   */
  private addAlpineLakeVista(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    halfW: number,
    chunkIndex: number,
    side: -1 | 1,
  ): void {
    const innerOff = side * (halfW + 18);
    const outerOff = side * (halfW + 148);
    const leftOff = Math.min(innerOff, outerOff);
    const rightOff = Math.max(innerOff, outerOff);

    chunkGroup.add(
      this.buildSimpleRibbon(spline, startS, chunkLen, 10, leftOff, rightOff, -5.8, -5.8, this.alpineLakeMat),
    );

    // Göl kıyısında sıcak ışıklı küçük dağ iskeleleri ve göl kulübeleri
    if (chunkIndex % 2 === 0) {
      const sp = spline.sampleAt(startS + 40);
      const pos = sp.position.clone().addScaledVector(sp.right, side * (halfW + 26));
      if (this.isClearOfRoadSpline(spline, pos.x, pos.z, startS + 40, halfW + 18)) {
        const lodge = new THREE.Group();
        lodge.position.set(pos.x, sp.position.y - 5.4, pos.z);
        lodge.rotation.y = sp.yaw;

        const deck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.3, 4.2), this.woodTrunkMat);
        deck.position.set(side * 4.5, 0.25, 0);
        const house = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.0, 5.2), this.valleyBodyMat);
        house.position.set(0, 1.6, 0);
        const win = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.3), this.warmWindowMat);
        win.position.set(-side * 3.12, 1.7, 0);
        win.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), this.tunnelLightMat);
        lantern.position.set(side * 8.6, 1.4, 0);

        lodge.add(deck, house, win, lantern);
        chunkGroup.add(lodge);
      }
    }
  }

  /**
   * Otoban ve dağ vadilerinde uzak yamaçlarda parıldayan sıcak kasaba/villa ışıkları (boşluk hissini yok eder).
   */
  private addDistantValleyLights(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    halfW: number,
    chunkIndex: number,
    side: -1 | 1,
  ): void {
    const dummy = new THREE.Object3D();
    const houseMats: THREE.Matrix4[] = [];
    const winMats: THREE.Matrix4[] = [];

    for (let i = 0; i < 6; i++) {
      const h1 = this.hash01(chunkIndex * 47 + i * 19 + (side > 0 ? 9 : 2));
      const h2 = this.hash01(chunkIndex * 71 + i * 29 + 5);
      const s = startS + h1 * chunkLen;
      const sp = spline.sampleAt(s);
      const lat = halfW + 46 + h2 * 78;
      const p = sp.position.clone().addScaledVector(sp.right, side * lat);

      if (!this.isClearOfRoadSpline(spline, p.x, p.z, s, halfW + 32)) continue;

      const y = sp.position.y - 3.2 + (h1 - 0.35) * 4.5;
      const w = 5.5 + h2 * 4.5;
      const h = 3.2 + h1 * 3.4;
      const d = 5.0 + h2 * 3.5;

      dummy.position.set(p.x, y + h * 0.5, p.z);
      dummy.rotation.set(0, sp.yaw + h2 * 0.6, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      houseMats.push(dummy.matrix.clone());

      // Yola dönük sıcak sarı pencere şeridi
      const wp = p.clone().addScaledVector(sp.right, -side * (w * 0.52));
      dummy.position.set(wp.x, y + h * 0.58, wp.z);
      dummy.rotation.set(0, sp.yaw, 0);
      dummy.scale.set(0.35, h * 0.34, d * 0.68);
      dummy.updateMatrix();
      winMats.push(dummy.matrix.clone());
    }

    this.addInstanced(chunkGroup, this.unitBoxGeo, this.valleyBodyMat, houseMats);
    this.addInstanced(chunkGroup, this.unitBoxGeo, this.valleyLightMat, winMats);
  }

  private getTunnelPortalSignMat(tunnelName: string): THREE.MeshBasicMaterial {
    const cached = this.tunnelSignCache.get(tunnelName);
    if (cached) return cached;

    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0f2922';
    ctx.fillRect(0, 0, 768, 128);
    ctx.strokeStyle = '#1ed760';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 752, 112);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(tunnelName, 384, 62);

    ctx.fillStyle = '#fde68a';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText('FARLARINIZI KONTROL EDİN  ·  SAKİN SÜRÜŞ', 384, 102);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    this.tunnelSignCache.set(tunnelName, mat);
    return mat;
  }

  private createMountainTunnelWallTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;

    // Üst kemer: koyu akustik beton nervürleri
    ctx.fillStyle = '#252936';
    ctx.fillRect(0, 0, 512, 512);

    for (let y = 0; y < 512; y += 32) {
      ctx.fillStyle = y % 64 === 0 ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.04)';
      ctx.fillRect(0, y, 512, 4);
    }

    // Alt duvar seramik güvenlik şeritleri (sol ve sağ kenar UV bandı)
    for (const bandX of [0, 424]) {
      ctx.fillStyle = '#383e4e';
      ctx.fillRect(bandX, 0, 88, 512);
      ctx.fillStyle = '#d97706';
      ctx.fillRect(bandX === 0 ? 52 : 454, 0, 8, 512);
    }

    // Zirve ortasında ince reflektif beton derzi
    ctx.fillStyle = 'rgba(255, 224, 178, 0.14)';
    ctx.fillRect(236, 0, 40, 512);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createAlpineWaterTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    g.addColorStop(0, '#16213e');
    g.addColorStop(0.5, '#2b2554');
    g.addColorStop(1, '#1a2748');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 160; i++) {
      const y = (i * 19) % 256;
      const x = (i * 53) % 256;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(232, 168, 255, 0.22)' : 'rgba(147, 197, 253, 0.16)';
      ctx.fillRect(x, y, 18 + (i % 24), 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 4);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildSimpleRibbon(
    spline: RoadSpline,
    startS: number,
    length: number,
    steps: number,
    leftOff: number,
    rightOff: number,
    yL: number,
    yR: number,
    mat: THREE.Material,
  ): THREE.Mesh {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sp = spline.sampleAt(startS + t * length);
      const pL = sp.position.clone().addScaledVector(sp.right, leftOff);
      const pR = sp.position.clone().addScaledVector(sp.right, rightOff);
      positions.push(pL.x, pL.y + yL, pL.z, pR.x, pR.y + yR, pR.z);
      uvs.push(0, t * 4, 1, t * 4);
      if (i < steps) {
        const r = i * 2;
        indices.push(r, r + 1, r + 2, r + 1, r + 3, r + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    this.sanitizeNormals(geo);
    return new THREE.Mesh(geo, mat);
  }

  private sanitizeNormals(geo: THREE.BufferGeometry): void {
    const norm = geo.attributes.normal;
    if (!norm) return;
    for (let i = 0; i < norm.count; i++) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      const lenSq = nx * nx + ny * ny + nz * nz;
      if (!Number.isFinite(lenSq) || lenSq < 1e-6) {
        norm.setXYZ(i, 0, 1, 0);
      }
    }
    norm.needsUpdate = true;
  }

  private createEmergencyExitSignTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 104;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0e6b3a';
    ctx.fillRect(0, 0, 256, 104);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, 246, 94);

    // Beyaz çıkış kapısı ve yön oku ikonu
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(20, 20, 34, 62);
    ctx.fillStyle = '#0e6b3a';
    ctx.fillRect(26, 26, 22, 50);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ACİL ÇIKIŞ', 68, 48);
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillStyle = '#bbf7d0';
    ctx.fillText('120 m  ➔', 68, 80);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildVerticalWall(
    spline: RoadSpline,
    startS: number,
    length: number,
    steps: number,
    latOffset: number,
    yBottom: number,
    yTop: number,
    mat: THREE.Material,
  ): THREE.Mesh {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sp = spline.sampleAt(startS + t * length);
      const base = sp.position.clone().addScaledVector(sp.right, latOffset);
      positions.push(base.x, base.y + yBottom, base.z, base.x, base.y + yTop, base.z);
      uvs.push(t * 8, 0, t * 8, 1);
      if (i < steps) {
        const r = i * 2;
        indices.push(r, r + 1, r + 2, r + 1, r + 3, r + 2);
        indices.push(r, r + 2, r + 1, r + 1, r + 2, r + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  }

  private addInstanced(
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

  private markShared<T extends THREE.BufferGeometry>(geo: T): T {
    geo.userData.shared = true;
    return geo;
  }

  /**
   * 9 adet kavisli, dışa doğru sarkan palmiye yaprağını tek hafif BufferGeometry içinde birleştirir
   * (tek InstancedMesh draw call ile gerçekçi palmiye silüeti).
   */
  private createPalmFrondCrownGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];
    const frondCount = 9;
    const segs = 5;

    for (let f = 0; f < frondCount; f++) {
      const angle = (f / frondCount) * Math.PI * 2;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const perpX = -sinA;
      const perpZ = cosA;
      const len = 3.1 + (f % 2) * 0.45;
      const baseVertex = positions.length / 3;

      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const r = t * len;
        // Önce hafif yukarı kalkıp sonra doğal zarafetle aşağı sarkan palmiye yayı
        const y = Math.sin(t * Math.PI * 0.85) * 0.95 - t * t * 1.28;
        const halfWidth = Math.sin(t * Math.PI) * 0.44 + (1 - t) * 0.08;

        const cx = cosA * r;
        const cz = sinA * r;
        positions.push(
          cx - perpX * halfWidth,
          y - halfWidth * 0.18,
          cz - perpZ * halfWidth,
          cx + perpX * halfWidth,
          y - halfWidth * 0.18,
          cz + perpZ * halfWidth,
        );

        if (s < segs) {
          const row = baseVertex + s * 2;
          indices.push(row, row + 1, row + 2, row + 1, row + 3, row + 2);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Kaba tek koni yerine dallı-budaklı, katmanlı çam/köknar silüeti (tek BufferGeometry -> tek InstancedMesh).
   */
  private createTieredPineGeometry(baseRadius: number, height: number): THREE.BufferGeometry {
    const geo = new THREE.ConeGeometry(baseRadius, height, 10, 6);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const normY = (y + height * 0.5) / height; // 0 (alt) .. 1 (tepe)
      const angle = Math.atan2(z, x);
      // 3 doğal dal katmanı + organik dal çıkıntıları
      const tierWave = 0.8 + Math.abs(Math.sin(normY * Math.PI * 3.0)) * 0.34;
      const boughJitter = 1.0 + Math.sin(angle * 5.0 + normY * 7.0) * 0.16;
      const scale = tierWave * boughJitter;
      pos.setXYZ(i, x * scale, y, z * scale);
    }
    geo.computeVertexNormals();
    this.sanitizeNormals(geo);
    return geo;
  }

  /**
   * Düz küre yerine doğal engebeli yapraklı ağaç tacı (sonbahar/orman silüeti).
   */
  private createOrganicFoliageClusterGeometry(): THREE.BufferGeometry {
    const geo = new THREE.IcosahedronGeometry(2.25, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const bump =
        0.86 +
        Math.sin(x * 1.7 + y * 1.3) * 0.14 +
        Math.cos(z * 1.9 - x * 1.1) * 0.12;
      pos.setXYZ(i, x * bump, y * bump * 0.92, z * bump);
    }
    geo.computeVertexNormals();
    this.sanitizeNormals(geo);
    return geo;
  }

  /**
   * Sivri piramit yerine mor alacakaranlık ufkuna yumuşakça eriyen yuvarlatılmış dağ sırtı kubbesi.
   */
  private createOrganicMountainRidgeGeometry(): THREE.BufferGeometry {
    const geo = new THREE.SphereGeometry(1.0, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const angle = Math.atan2(z, x);
      const ridgeProfile =
        1.0 +
        Math.sin(angle * 2.0 + 0.5) * 0.22 +
        Math.cos(angle * 4.0 - 0.8) * 0.1;
      const saddle = y * (0.85 + Math.sin(x * 2.4 + z * 1.8) * 0.2);
      pos.setXYZ(i, x * ridgeProfile, Math.max(0, saddle), z * ridgeProfile);
    }
    geo.computeVertexNormals();
    this.sanitizeNormals(geo);
    return geo;
  }

  private hash01(n: number): number {
    let x = (n | 0) ^ 0x45d9f3b;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    return (((x ^ (x >>> 16)) >>> 0) % 10000) / 10000;
  }

  private createExpresswayAsphaltTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 1024;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#2d323b';
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 20000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }

    // road's pin.jpg: sol sarı omuz çizgisi + sağ beyaz omuz çizgisi + net beyaz kesikli şerit çizgileri
    ctx.fillStyle = '#facc15';
    ctx.fillRect(26, 0, 14, h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(w - 40, 0, 14, h);

    ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
    for (const dx of [w * 0.34, w * 0.66]) {
      for (let y = 24; y < h; y += 220) {
        ctx.fillRect(dx - 6, y, 12, 110);
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createMountainAsphaltTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 1024;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#323740';
    ctx.fillRect(0, 0, w, h);

    for (let i = 0; i < 18000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }

    // indir 16 & Road.jpg: net beyaz kenar çizgileri + ortada belirgin beyaz kesikli şerit
    ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.fillRect(32, 0, 14, h);
    ctx.fillRect(w - 46, 0, 14, h);

    for (let y = 28; y < h; y += 230) {
      ctx.fillRect(w * 0.5 - 7, y, 14, 128);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createMeadowGrassTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#1b2829';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 14000; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(54, 82, 76, 0.16)' : 'rgba(14, 18, 28, 0.22)';
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createStoneWallTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#33363d';
    ctx.fillRect(0, 0, 512, 256);

    const rows = 8;
    const rowH = 256 / rows;
    for (let r = 0; r < rows; r++) {
      let x = (r % 2) * -28;
      while (x < 512) {
        const bw = 44 + ((r * 17 + Math.abs(x)) % 34);
        const shade = 78 + ((r * 31 + Math.abs(x) * 7) % 36);
        ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 6})`;
        ctx.fillRect(x + 2, r * rowH + 2, bw - 4, rowH - 4);
        x += bw;
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createPalmBarkTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#5c524c';
    ctx.fillRect(0, 0, 64, 256);
    for (let y = 0; y < 256; y += 12) {
      ctx.fillStyle = y % 24 === 0 ? 'rgba(30,24,22,0.42)' : 'rgba(215,200,188,0.18)';
      ctx.fillRect(0, y, 64, 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHighwaySignTexture(line1: string, line2: string, bg: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 8;
    ctx.strokeRect(12, 12, 488, 232);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 42px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(line1, 256, 108);
    ctx.fillStyle = '#fde68a';
    ctx.font = '700 36px system-ui, sans-serif';
    ctx.fillText(line2, 256, 182);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createAlpineRestFasciaTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#181818';
    ctx.fillRect(0, 0, 512, 64);
    ctx.fillStyle = '#1DB954';
    ctx.fillRect(0, 54, 512, 4);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ORMAN MOLASI  ·  KAHVE  ·  YAKIT  ·  24/7', 256, 38);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}

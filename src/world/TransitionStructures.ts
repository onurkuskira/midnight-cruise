import * as THREE from 'three';
import type { RoadSpline } from './RoadSpline.ts';

/**
 * Şehir <-> Route 66 geçiş yol yapılarını oluşturur:
 * - Kavşak / Göbek (roundabout): geniş dönel kavşak meydanı, kavisli bordür adaları, yön tabelaları
 * - Battı-Çıktı Alt Geçit (underpass): iki yanda beton istinat duvarları, üstten geçen cadde köprüsü, tavan ışıkları
 * - Üst Geçit Köprüsü / Viyadük (overpass): beton viyadük ayakları, korkuluk parapeti, otoyol baş üstü tabelası
 * - Otoyol Bağlantı Rampası (onramp): katılım şeridi, kılavuz dubaları ve otoyol yön levhaları
 */
export class TransitionStructures {
  private readonly concreteMat: THREE.MeshStandardMaterial;
  private readonly darkConcreteMat: THREE.MeshStandardMaterial;
  private readonly plazaAsphaltMat: THREE.MeshStandardMaterial;
  private readonly steelMat: THREE.MeshStandardMaterial;
  private readonly turfMat: THREE.MeshStandardMaterial;
  private readonly hazardMat: THREE.MeshBasicMaterial;
  private readonly tunnelLightMat: THREE.MeshBasicMaterial;
  private readonly curbGlowMat: THREE.MeshBasicMaterial;
  private readonly gantryOutTex: THREE.CanvasTexture;
  private readonly gantryInTex: THREE.CanvasTexture;
  private readonly roundaboutSignTex: THREE.CanvasTexture;
  private readonly chevronTex: THREE.CanvasTexture;

  constructor() {
    this.concreteMat = new THREE.MeshStandardMaterial({
      map: this.createArchitecturalTunnelWallTexture(),
      roughness: 0.84,
      metalness: 0.06,
    });
    this.darkConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x292d38,
      roughness: 0.88,
      metalness: 0.08,
    });
    this.plazaAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x2a2e37,
      roughness: 0.72,
      metalness: 0.08,
    });
    this.steelMat = new THREE.MeshStandardMaterial({
      color: 0x3a4352,
      roughness: 0.45,
      metalness: 0.65,
    });
    this.turfMat = new THREE.MeshStandardMaterial({
      color: 0x263428,
      roughness: 0.95,
    });
    this.hazardMat = new THREE.MeshBasicMaterial({
      map: this.createHazardTexture(),
    });
    this.tunnelLightMat = new THREE.MeshBasicMaterial({
      color: 0xffdfa8,
    });
    this.curbGlowMat = new THREE.MeshBasicMaterial({
      color: 0xf5b963,
    });

    this.gantryOutTex = this.createHighwayGantryTexture(
      'KUZEY OTOBANI  ·  ORMAN & DAĞ',
      'ALP GEÇİDİ  ·  MANZARA YOLU   ↗',
      '#14532d',
      '#86efac',
    );
    this.gantryInTex = this.createHighwayGantryTexture(
      'ŞEHİR MERKEZİ  ·  MOR BULVAR',
      'PALMİYE SAHİLİ  ·  TÜM YÖNLER   ↓',
      '#3b1f6e',
      '#f5d0fe',
    );
    this.roundaboutSignTex = this.createRoundaboutSignTexture();
    this.chevronTex = this.createChevronTexture();
  }

  /**
   * Şehir çıkışı / girişi dönel kavşak / göbek geçişi (sürüş şeritlerini kapatmadan geniş meydan ve peyzaj adaları).
   */
  addRoundabout(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
  ): void {
    const halfW = roadWidth / 2;

    // 1. İki yanda genişleyen kavşak asfalt apronu (spline'a tam uyumlu, asla yolun üstüne taşmaz)
    chunkGroup.add(
      this.buildRibbon(spline, startS, chunkLen, 16, -(halfW + 10.5), -halfW, -0.04, -0.015, this.plazaAsphaltMat),
    );
    chunkGroup.add(
      this.buildRibbon(spline, startS, chunkLen, 16, halfW, halfW + 10.5, -0.015, -0.04, this.plazaAsphaltMat),
    );

    // 2. Kavşak ortasında iki yanda dairesel peyzajlı göbek/refüj adaları + kehribar yön halkası
    const centerSample = spline.sampleAt(startS + chunkLen * 0.5);
    for (const side of [-1, 1] as const) {
      const island = new THREE.Group();
      const pos = centerSample.position
        .clone()
        .addScaledVector(centerSample.right, side * (halfW + 7.2));
      island.position.set(pos.x, pos.y, pos.z);
      island.rotation.y = centerSample.yaw;

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(4.4, 4.7, 0.36, 20),
        this.concreteMat,
      );
      base.position.y = 0.14;
      island.add(base);

      const turf = new THREE.Mesh(
        new THREE.CylinderGeometry(3.8, 4.0, 0.22, 20),
        this.turfMat,
      );
      turf.position.y = 0.34;
      island.add(turf);

      const glowRing = new THREE.Mesh(
        new THREE.TorusGeometry(4.52, 0.06, 8, 28),
        this.curbGlowMat,
      );
      glowRing.rotation.x = Math.PI / 2;
      glowRing.position.y = 0.28;
      island.add(glowRing);

      // Kavşak dönel yön tabelası + yüksek aydınlatma kulesi
      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.16, 10.5, 10),
        this.steelMat,
      );
      tower.position.y = 5.25;
      island.add(tower);

      const lampHead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.68, 0.45, 0.26, 12),
        this.tunnelLightMat,
      );
      lampHead.position.y = 10.5;
      island.add(lampHead);

      const signBoard = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 1.05, 0.08),
        new THREE.MeshBasicMaterial({ map: this.roundaboutSignTex }),
      );
      signBoard.position.set(-side * 2.2, 2.35, 2.6);
      signBoard.rotation.y = side > 0 ? -0.35 : 0.35;
      island.add(signBoard);

      chunkGroup.add(island);
    }

    // 3. Kılavuz şevron levhaları (kavşak kenarı boyunca)
    for (let sOff = 10; sOff < chunkLen; sOff += 18) {
      const sp = spline.sampleAt(startS + sOff);
      for (const side of [-1, 1] as const) {
        const postGroup = new THREE.Group();
        const p = sp.position.clone().addScaledVector(sp.right, side * (halfW + 1.4));
        postGroup.position.copy(p);
        postGroup.rotation.y = sp.yaw;

        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.55, 6), this.steelMat);
        post.position.y = 0.78;
        const board = new THREE.Mesh(
          new THREE.BoxGeometry(0.7, 0.55, 0.05),
          new THREE.MeshBasicMaterial({ map: this.chevronTex }),
        );
        board.position.y = 1.4;
        postGroup.add(post, board);
        chunkGroup.add(postGroup);
      }
    }
  }

  /**
   * Gerçekçi Battı-Çıktı Alt Geçit (sunken concrete underpass):
   * İki yanda beton istinat duvarları, üstten geçen şehir caddesi köprü tabliyesi,
   * gabari şeridi ve sıcak tünel tavan aydınlatmaları.
   */
  addUnderpass(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
  ): void {
    const halfW = roadWidth / 2;

    // 1. İki yanda spline'ı tam takip eden beton istinat duvarları (y: -0.4 -> +5.85 m)
    for (const side of [-1, 1] as const) {
      const innerX = side * (halfW + 0.55);
      const wall = this.buildVerticalWallRibbon(
        spline,
        startS,
        chunkLen,
        16,
        innerX,
        -0.45,
        5.85,
        this.concreteMat,
      );
      chunkGroup.add(wall);

      // Duvar üstü korkuluk bordürü
      const topCap = this.buildRibbon(
        spline,
        startS,
        chunkLen,
        16,
        side < 0 ? innerX - 1.4 : innerX,
        side < 0 ? innerX : innerX + 1.4,
        5.85,
        5.85,
        this.darkConcreteMat,
      );
      chunkGroup.add(topCap);

      // Duvar ortasında sıcak yansıtıcı kılavuz şeridi
      const stripe = this.buildVerticalWallRibbon(
        spline,
        startS,
        chunkLen,
        16,
        side * (halfW + 0.48),
        1.05,
        1.22,
        this.curbGlowMat,
      );
      chunkGroup.add(stripe);
    }

    // 2. Üstten enine geçen şehir bulvarı köprüsü (alt geçidin ortasında 26 m uzunlukta tavan)
    const midS = startS + chunkLen * 0.5;
    const midSample = spline.sampleAt(midS);
    const bridge = new THREE.Group();
    bridge.position.copy(midSample.position);
    bridge.rotation.order = 'YXZ';
    bridge.rotation.y = midSample.yaw;
    bridge.rotation.x = midSample.slopePitch;

    const clearanceY = 5.65; // Tavan yüksekliği (kabin gözü ~1.25m, son derece ferah)
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(roadWidth + 14, 1.35, 24),
      this.darkConcreteMat,
    );
    deck.position.set(0, clearanceY + 0.68, 0);
    bridge.add(deck);

    // Üst köprü yan korkulukları + üstten geçen çevre yolu aydınlatma direkleri (alt geçidin kullanım amacı net görünür!)
    for (const bz of [-11.7, 11.7]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(roadWidth + 24, 1.05, 0.35),
        this.darkConcreteMat,
      );
      rail.position.set(0, clearanceY + 1.85, bz);
      bridge.add(rail);

      for (const lx of [-10, 0, 10]) {
        const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.6, 6), this.steelMat);
        lampPole.position.set(lx, clearanceY + 4.1, bz);
        const lampBulb = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.25), this.tunnelLightMat);
        lampBulb.position.set(lx, clearanceY + 6.4, bz);
        bridge.add(lampPole, lampBulb);
      }
    }

    // Üst köprüde enine geçen çevre yolu araç farı/stop ışığı silüetleri (canlı köprü hissi)
    const crossHeadMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8 });
    const crossTailMat = new THREE.MeshBasicMaterial({ color: 0xff3b3b });
    for (const cx of [-6.5, 5.2]) {
      const carSil = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.25, 1.9), this.steelMat);
      carSil.position.set(cx, clearanceY + 2.0, cx < 0 ? -4.2 : 4.2);
      const glowL = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.22, 1.3),
        cx < 0 ? crossHeadMat : crossTailMat,
      );
      glowL.position.set(cx + (cx < 0 ? 2.15 : -2.15), clearanceY + 1.95, cx < 0 ? -4.2 : 4.2);
      bridge.add(carSil, glowL);
    }

    // Giriş ve çıkış yüzlerinde sarı-siyah gabari uyarı bandı
    for (const hz of [-12.05, 12.05]) {
      const hazard = new THREE.Mesh(
        new THREE.BoxGeometry(roadWidth + 1.2, 0.45, 0.08),
        this.hazardMat,
      );
      hazard.position.set(0, clearanceY + 0.25, hz);
      bridge.add(hazard);
    }

    // Alt geçit tavan sıcak sodyum aydınlatma şeritleri (2 sıra x 4 armatür)
    for (const lx of [-3.6, 3.6]) {
      for (const lz of [-8.5, -2.8, 2.8, 8.5]) {
        const lightBar = new THREE.Mesh(
          new THREE.BoxGeometry(0.45, 0.08, 2.8),
          this.tunnelLightMat,
        );
        lightBar.position.set(lx, clearanceY - 0.04, lz);
        bridge.add(lightBar);
      }
    }

    // Alt geçit içi sıcak ortam ışığı (tek hafif PointLight)
    const underpassLight = new THREE.PointLight(0xffcf87, 22, 34, 1.5);
    underpassLight.position.set(0, clearanceY - 0.8, 0);
    bridge.add(underpassLight);

    chunkGroup.add(bridge);
  }

  /**
   * Zemin seviyesindeki otoyol parçaları için duvar/parapet eklemeden yalnızca
   * zarif baş üstü çelik yön tabelası (Highway Overhead Gantry) kurar.
   */
  addHighwayGantry(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    s: number,
    roadWidth: number,
    isEnteringScenic: boolean,
  ): void {
    const sp = spline.sampleAt(s);
    const gantry = new THREE.Group();
    gantry.position.copy(sp.position);
    gantry.rotation.y = sp.yaw;

    const spanW = roadWidth + 3.2;
    for (const gx of [-spanW / 2, spanW / 2]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.38, 7.6, 0.38), this.steelMat);
      leg.position.set(gx, 3.8, 0);
      gantry.add(leg);
    }

    const truss = new THREE.Mesh(new THREE.BoxGeometry(spanW + 0.4, 0.48, 0.4), this.steelMat);
    truss.position.set(0, 7.2, 0);
    gantry.add(truss);

    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(10.6, 2.3, 0.14),
      new THREE.MeshBasicMaterial({
        map: isEnteringScenic ? this.gantryOutTex : this.gantryInTex,
      }),
    );
    signBoard.position.set(0, 6.75, 0.24);
    gantry.add(signBoard);

    chunkGroup.add(gantry);
  }

  /**
   * Yükseltilmiş Üst Geçit Köprüsü / Viyadük (overpass):
   * Alçak profilli koyu beton kenar korkuluğu, köprü taşıyıcı ayakları ve isteğe bağlı baş üstü tabela.
   */
  addOverpass(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
    isEnteringRoute66: boolean,
    withGantry: boolean,
  ): void {
    const halfW = roadWidth / 2;

    // 1. İki yanda alçak profilli koyu köprü korkuluk bordürü (dev gri duvar yerine zarif 0.78m parapet)
    for (const side of [-1, 1] as const) {
      chunkGroup.add(
        this.buildVerticalWallRibbon(
          spline,
          startS,
          chunkLen,
          16,
          side * (halfW + 0.36),
          -0.05,
          0.78,
          this.darkConcreteMat,
        ),
      );
      chunkGroup.add(
        this.buildVerticalWallRibbon(
          spline,
          startS,
          chunkLen,
          16,
          side * (halfW + 0.62),
          -1.05,
          0.78,
          this.darkConcreteMat,
        ),
      );
      chunkGroup.add(
        this.buildRibbon(
          spline,
          startS,
          chunkLen,
          16,
          side < 0 ? -(halfW + 0.62) : halfW + 0.36,
          side < 0 ? -(halfW + 0.36) : halfW + 0.62,
          0.78,
          0.78,
          this.steelMat,
        ),
      );
    }

    // 2. Güçlü betonarme viyadük taşıyıcı ayakları (her 26 m'de bir çift kolon + başlık kirişi)
    for (let off = 14; off < chunkLen; off += 26) {
      const sp = spline.sampleAt(startS + off);
      const pierGroup = new THREE.Group();
      pierGroup.position.copy(sp.position);
      pierGroup.rotation.y = sp.yaw;

      const capBeam = new THREE.Mesh(
        new THREE.BoxGeometry(roadWidth + 1.2, 0.95, 1.4),
        this.darkConcreteMat,
      );
      capBeam.position.y = -1.25;
      pierGroup.add(capBeam);

      for (const px of [-4.2, 4.2]) {
        const col = new THREE.Mesh(
          new THREE.CylinderGeometry(0.68, 0.82, 18, 10),
          this.darkConcreteMat,
        );
        col.position.set(px, -10.2, 0);
        pierGroup.add(col);
      }
      chunkGroup.add(pierGroup);
    }

    // 3. Baş üstü çelik otoyol yön tabelası (Highway Overhead Gantry)
    if (withGantry) {
      this.addHighwayGantry(chunkGroup, spline, startS + chunkLen * 0.45, roadWidth, isEnteringRoute66);
    }
  }

  /**
   * Şehir -> Otoyol katılım rampası (onramp): sağda birleşen rampa asfaltı, kılavuz direkleri ve yön levhası.
   */
  addOnRamp(
    chunkGroup: THREE.Group,
    spline: RoadSpline,
    startS: number,
    chunkLen: number,
    roadWidth: number,
  ): void {
    const halfW = roadWidth / 2;

    // Sağ kenarda yumuşak birleşen otoyol katılım şeridi
    chunkGroup.add(
      this.buildRibbon(
        spline,
        startS,
        chunkLen,
        16,
        halfW - 0.1,
        halfW + 4.4,
        -0.015,
        -0.04,
        this.plazaAsphaltMat,
      ),
    );

    // Kılavuz şevron direkleri
    for (let off = 12; off < chunkLen; off += 20) {
      const sp = spline.sampleAt(startS + off);
      const marker = new THREE.Group();
      const pos = sp.position.clone().addScaledVector(sp.right, halfW + 4.8);
      marker.position.copy(pos);
      marker.rotation.y = sp.yaw;

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.35, 6), this.steelMat);
      post.position.y = 0.68;
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.28, 0.16), this.curbGlowMat);
      cap.position.y = 1.25;
      marker.add(post, cap);
      chunkGroup.add(marker);
    }
  }

  private buildRibbon(
    spline: RoadSpline,
    startS: number,
    length: number,
    steps: number,
    leftOffset: number,
    rightOffset: number,
    yLeft: number,
    yRight: number,
    mat: THREE.Material,
  ): THREE.Mesh {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sp = spline.sampleAt(startS + t * length);
      const pL = sp.position.clone().addScaledVector(sp.right, leftOffset);
      const pR = sp.position.clone().addScaledVector(sp.right, rightOffset);
      positions.push(pL.x, pL.y + yLeft, pL.z, pR.x, pR.y + yRight, pR.z);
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
    return new THREE.Mesh(geo, mat);
  }

  private buildVerticalWallRibbon(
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
      uvs.push(t * 10, 0, t * 10, 1);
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

  private createArchitecturalTunnelWallTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    // Üst bölüm: mimari nervürlü koyu beton; alt bölüm: modern seramik tünel kaplaması
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, '#1f2330');
    g.addColorStop(0.55, '#2b303f');
    g.addColorStop(0.56, '#3b4152');
    g.addColorStop(0.92, '#2d3240');
    g.addColorStop(1.0, '#171922');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Dikey beton kalıp ek yerleri ve seramik derzleri
    ctx.strokeStyle = 'rgba(10, 12, 18, 0.5)';
    ctx.lineWidth = 3;
    for (let x = 0; x < 512; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.5;
    for (let y = 148; y < 245; y += 22) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHighwayGantryTexture(
    title: string,
    subtitle: string,
    bgColor: string,
    accentColor: string,
  ): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 1024, 256);

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, 996, 228);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 56px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 512, 114);

    ctx.fillStyle = accentColor;
    ctx.font = '700 36px system-ui, sans-serif';
    ctx.fillText(subtitle, 512, 186);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRoundaboutSignTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#1e3a5f';
    ctx.fillRect(0, 0, 320, 160);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 304, 144);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('↺  KAVŞAK', 160, 68);
    ctx.fillStyle = '#c084fc';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.fillText('OTOBAN  →', 160, 116);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createChevronTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 96;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#18181b';
    ctx.fillRect(0, 0, 128, 96);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 16;
    ctx.beginPath();
    ctx.moveTo(42, 14);
    ctx.lineTo(86, 48);
    ctx.lineTo(42, 82);
    ctx.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHazardTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#18181b';
    for (let x = -64; x < 320; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.lineTo(x + 24, 64);
      ctx.lineTo(x + 56, 0);
      ctx.lineTo(x + 32, 0);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(6, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}

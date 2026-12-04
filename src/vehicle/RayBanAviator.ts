import * as THREE from 'three';

let sharedAviatorGeos: {
  leftLens: THREE.ShapeGeometry;
  rightLens: THREE.ShapeGeometry;
  leftRim: THREE.TubeGeometry;
  rightRim: THREE.TubeGeometry;
} | null = null;

function createTeardropShape(side: -1 | 1): THREE.Shape {
  // Klasik Ray-Ban RB3025 Pilot (Aviator) damla lens profili (side: -1 sol, +1 sağ)
  const s = side;
  const shape = new THREE.Shape();
  shape.moveTo(s * 0.008, 0.017);
  // Üst kaş hattı (hafif dışa doğru düz-kavisli)
  shape.bezierCurveTo(s * 0.024, 0.020, s * 0.048, 0.019, s * 0.060, 0.011);
  // Dış şakak kıvrımı -> aşağı dış yanak damlası
  shape.bezierCurveTo(s * 0.068, 0.004, s * 0.067, -0.014, s * 0.056, -0.024);
  // Alt damla eğrisi (dış tarafta daha derin, içe doğru zarifçe yükselir)
  shape.bezierCurveTo(s * 0.044, -0.032, s * 0.022, -0.028, s * 0.012, -0.015);
  // Burun kenarı (yukarı köprüye bağlanır)
  shape.bezierCurveTo(s * 0.005, -0.005, s * 0.004, 0.009, s * 0.008, 0.017);
  return shape;
}

function createRimTubeFromShape(shape: THREE.Shape, radius = 0.0016): THREE.TubeGeometry {
  const pts2d = shape.getPoints(30);
  const pts3d = pts2d.map((p) => {
    // Hafif yüz kavisli (wrap-around) Z eğrisi
    const bendZ = Math.abs(p.x) * Math.abs(p.x) * 2.1;
    return new THREE.Vector3(p.x, p.y, bendZ);
  });
  const curve = new THREE.CatmullRomCurve3(pts3d, true, 'centripetal');
  return new THREE.TubeGeometry(curve, 36, radius, 7, true);
}

function getAviatorGeometries() {
  if (!sharedAviatorGeos) {
    const leftShape = createTeardropShape(-1);
    const rightShape = createTeardropShape(1);

    const bendGeometry = (geo: THREE.ShapeGeometry): THREE.ShapeGeometry => {
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        pos.setZ(i, Math.abs(x) * Math.abs(x) * 2.1);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return geo;
    };

    sharedAviatorGeos = {
      leftLens: bendGeometry(new THREE.ShapeGeometry(leftShape, 24)),
      rightLens: bendGeometry(new THREE.ShapeGeometry(rightShape, 24)),
      leftRim: createRimTubeFromShape(leftShape),
      rightRim: createRimTubeFromShape(rightShape),
    };
  }
  return sharedAviatorGeos;
}

/**
 * İkonik 3B Ray-Ban RB3025 Pilot Gözlüğü (Aviator):
 * - İnce 18K fırçalanmış altın metal tel çerçeve + çift burun/kaş köprüsü
 * - Damla formlu G-15 koyu yeşil-füme polarize yansımalı camlar
 * - İnce altın saplar ve uçlarda kavisli siyah asetat kulakçıklar
 * Hem birinci şahıs elde tutma animasyonunda hem de yolcu avatarlarının yüzünde kullanılır.
 */
export function createRayBanAviatorMesh(scale = 1.0): THREE.Group {
  const group = new THREE.Group();
  const geos = getAviatorGeometries();

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xe3c072,
    roughness: 0.2,
    metalness: 0.92,
    envMapIntensity: 1.45,
    fog: false,
  });

  const lensMat = new THREE.MeshStandardMaterial({
    color: 0x0f1f17, // İkonik Ray-Ban G-15 koyu yeşil-duman tonu
    emissive: 0x06100c,
    emissiveIntensity: 0.25,
    roughness: 0.07,
    metalness: 0.68,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    fog: false,
  });

  const nosePadMat = new THREE.MeshStandardMaterial({
    color: 0xf4eee0,
    roughness: 0.35,
    metalness: 0.05,
    transparent: true,
    opacity: 0.72,
    fog: false,
  });

  const tipMat = new THREE.MeshStandardMaterial({
    color: 0x161210,
    roughness: 0.32,
    metalness: 0.12,
    fog: false,
  });

  // Sol ve sağ damla lens + ince altın çerçeve
  const leftLens = new THREE.Mesh(geos.leftLens, lensMat);
  const rightLens = new THREE.Mesh(geos.rightLens, lensMat);
  const leftRim = new THREE.Mesh(geos.leftRim, goldMat);
  const rightRim = new THREE.Mesh(geos.rightRim, goldMat);
  group.add(leftLens, rightLens, leftRim, rightRim);

  // 1. Üst düz pilot kaş çıtası (signature Aviator top bar)
  const browBar = new THREE.Mesh(new THREE.CylinderGeometry(0.00145, 0.00145, 0.044, 8), goldMat);
  browBar.rotation.z = Math.PI / 2;
  browBar.position.set(0, 0.0185, 0.0005);
  group.add(browBar);

  // 2. Kavisli alt burun köprüsü
  const bridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.011, 0.0085, 0.0005),
    new THREE.Vector3(0, 0.0115, -0.0015),
    new THREE.Vector3(0.011, 0.0085, 0.0005),
  ]);
  const noseBridge = new THREE.Mesh(new THREE.TubeGeometry(bridgeCurve, 12, 0.00135, 6, false), goldMat);
  group.add(noseBridge);

  // Şeffaf silikon burun pedleri
  for (const side of [-1, 1] as const) {
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 8, 6), nosePadMat);
    pad.scale.set(0.55, 1.35, 0.65);
    pad.position.set(side * 0.0085, 0.0015, 0.006);
    group.add(pad);

    // Menteşe + ince altın metal sap + kıvrımlı kulak ucu
    const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.0034, 0.0045), goldMat);
    hinge.position.set(side * 0.0635, 0.0085, 0.008);
    group.add(hinge);

    const temple = new THREE.Mesh(new THREE.CylinderGeometry(0.00125, 0.00115, 0.095, 7), goldMat);
    temple.rotation.x = Math.PI / 2;
    temple.position.set(side * 0.0645, 0.0085, 0.056);
    group.add(temple);

    const earTipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.0645, 0.0085, 0.102),
      new THREE.Vector3(side * 0.064, 0.006, 0.118),
      new THREE.Vector3(side * 0.062, -0.009, 0.128),
    ]);
    const earTip = new THREE.Mesh(new THREE.TubeGeometry(earTipCurve, 10, 0.0021, 6, false), tipMat);
    group.add(earTip);
  }

  group.scale.setScalar(scale);
  return group;
}

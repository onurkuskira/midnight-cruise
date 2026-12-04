import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SEAT_EYE_POSITIONS } from '../shared/constants.ts';
import type { SeatId, SteeringSide } from '../shared/types.ts';
import { createRayBanAviatorMesh } from './RayBanAviator.ts';

export type HandActionType =
  | 'shift'
  | 'wiper'
  | 'headlight'
  | 'mirror'
  | 'track'
  | 'sunglasses_on'
  | 'sunglasses_off';

interface ActiveHandAction {
  type: HandActionType;
  elapsed: number;
  duration: number;
  overlayTriggered: boolean;
}

interface IkArmRig {
  root: THREE.Group;
  upperMesh: THREE.Mesh;
  elbowMesh: THREE.Mesh;
  forearmMesh: THREE.Mesh;
  cuffMesh: THREE.Mesh;
}

/**
 * Birinci şahıs sürücü elleri, 2-eklemli tam IK kollar (kesik/havada kalan kol sıfır!)
 * ve yavaş sinematik 3B Ray-Ban Pilot gözlüğü takma/çıkarma animasyon yöneticisi.
 */
export class DriverHandsController {
  private readonly cockpitRoot: THREE.Group;
  private readonly gltfLoader = new GLTFLoader();
  private steeringWheel: THREE.Group | null = null;

  private readonly leftHandMount = new THREE.Group();
  private readonly leftHandSlot = new THREE.Group();
  private readonly rightHandRoot = new THREE.Group();
  private readonly rightForearmPivot = new THREE.Group();
  private readonly rightHandSlot = new THREE.Group();
  private readonly heldSunglasses = new THREE.Group();

  private readonly leftArmRig: IkArmRig;
  private readonly rightArmRig: IkArmRig;
  private leftWristSocket: THREE.Object3D | null = null;
  private rightWristSocket: THREE.Object3D | null = null;

  private steeringSide: SteeringSide = 'left';
  private localSeat: SeatId = 'front-left';
  private isDriverSeat = true;

  private activeAction: ActiveHandAction | null = null;
  private onSunglassesOverlaySync?: (wearing: boolean) => void;

  private readonly restPos = new THREE.Vector3();
  private readonly currentHandPos = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpShoulder = new THREE.Vector3();
  private readonly tmpLeftShoulder = new THREE.Vector3();
  private readonly tmpLeftWristWorld = new THREE.Vector3();
  private readonly tmpLeftWristLocal = new THREE.Vector3();
  private readonly tmpRightWristWorld = new THREE.Vector3();
  private readonly tmpRightWristLocal = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpElbow = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpSide = new THREE.Vector3();
  private readonly tmpBend = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpInvCockpit = new THREE.Matrix4();

  private readonly skinMat = new THREE.MeshStandardMaterial({
    color: 0xdba98a,
    roughness: 0.56,
    metalness: 0.02,
    fog: false,
  });
  private readonly sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e28,
    roughness: 0.86,
    metalness: 0.03,
    fog: false,
  });
  private readonly cuffMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e28,
    roughness: 0.84,
    metalness: 0.04,
    fog: false,
  });

  constructor(cockpitRoot: THREE.Group) {
    this.cockpitRoot = cockpitRoot;
    this.leftHandMount.add(this.leftHandSlot);
    this.rightForearmPivot.add(this.rightHandSlot);
    this.leftArmRig = this.createIkArmRig();
    this.rightArmRig = this.createIkArmRig();
    this.buildFallbackHands();
    this.setupHeldSunglasses();
    this.rightHandRoot.add(this.rightForearmPivot);
    void this.loadSculptedBlenderHands();
  }

  private createIkArmRig(): IkArmRig {
    const root = new THREE.Group();
    // Birim uzunluklu konik ceket kolu (Y ekseni boyunca 1m) -> omuz-dirsek-bilek arasına kesintisiz bağlanır
    const upperGeo = new THREE.CylinderGeometry(0.045, 0.054, 1.0, 14);
    const forearmGeo = new THREE.CylinderGeometry(0.035, 0.045, 1.0, 14);
    const elbowGeo = new THREE.SphereGeometry(0.045, 12, 10);
    const cuffGeo = new THREE.SphereGeometry(0.035, 12, 10);

    const upperMesh = new THREE.Mesh(upperGeo, this.sleeveMat);
    const elbowMesh = new THREE.Mesh(elbowGeo, this.sleeveMat);
    const forearmMesh = new THREE.Mesh(forearmGeo, this.sleeveMat);
    const cuffMesh = new THREE.Mesh(cuffGeo, this.cuffMat);

    root.add(upperMesh, elbowMesh, forearmMesh, cuffMesh);
    return { root, upperMesh, elbowMesh, forearmMesh, cuffMesh };
  }

  private async loadSculptedBlenderHands(): Promise<void> {
    const calibrate = (scene: THREE.Group): void => {
      scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.fog = false;
            m.envMapIntensity = Math.min(m.envMapIntensity || 1, 0.9);
          }
        }
      });
    };

    try {
      const [leftGltf, rightGltf, aviatorGltf] = await Promise.all([
        this.gltfLoader.loadAsync('/assets/models/driver_hand_left.glb'),
        this.gltfLoader.loadAsync('/assets/models/driver_hand_right.glb'),
        this.gltfLoader.loadAsync('/assets/models/rayban_aviator.glb').catch(() => null),
      ]);

      calibrate(leftGltf.scene);
      this.leftHandSlot.clear();
      this.leftHandSlot.add(leftGltf.scene);
      this.leftWristSocket = leftGltf.scene.getObjectByName('LeftWristSocket') ?? null;

      calibrate(rightGltf.scene);
      this.rightHandSlot.clear();
      this.rightHandSlot.add(rightGltf.scene);
      this.rightWristSocket = rightGltf.scene.getObjectByName('RightWristSocket') ?? null;

      if (aviatorGltf) {
        aviatorGltf.scene.traverse((obj) => {
          if (!(obj instanceof THREE.Mesh)) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              m.fog = false;
              if (m.name === 'AviatorLensMat') {
                m.transparent = true;
                m.opacity = 0.84;
                m.roughness = 0.06;
                m.metalness = 0.34;
                m.envMapIntensity = 1.35;
              } else if (m.name === 'AviatorGoldMat') {
                m.envMapIntensity = 1.4;
              }
            }
          }
        });
        aviatorGltf.scene.scale.setScalar(1.06);
        this.heldSunglasses.clear();
        this.heldSunglasses.add(aviatorGltf.scene);
      }
    } catch {
      // GLB yüklenemezse yedek eller ve gözlük korunur
    }
  }

  setOnSunglassesOverlaySync(cb: (wearing: boolean) => void): void {
    this.onSunglassesOverlaySync = cb;
  }

  attachToCockpit(steeringWheel: THREE.Group, steeringSide: SteeringSide): void {
    this.steeringSide = steeringSide;
    this.steeringWheel = steeringWheel;

    // Sol el doğrudan direksiyon simidinin 9:30 hizasına milimetrik oturur
    if (this.leftHandMount.parent) {
      this.leftHandMount.parent.remove(this.leftHandMount);
    }
    this.leftHandMount.position.set(-0.16, 0.04, 0.0);
    this.leftHandMount.rotation.set(0.0, 0.0, -0.24);
    steeringWheel.add(this.leftHandMount);

    // Sağ el ve her iki IK ceket kolu kokpit köküne bağlanır (asla kesik veya boşlukta kalmaz!)
    if (this.rightHandRoot.parent !== this.cockpitRoot) {
      this.cockpitRoot.add(this.rightHandRoot);
    }
    if (this.leftArmRig.root.parent !== this.cockpitRoot) {
      this.cockpitRoot.add(this.leftArmRig.root);
    }
    if (this.rightArmRig.root.parent !== this.cockpitRoot) {
      this.cockpitRoot.add(this.rightArmRig.root);
    }

    this.recomputeRestPosition();
    this.currentHandPos.copy(this.restPos);
    this.rightHandRoot.position.copy(this.restPos);
  }

  setSeatContext(seat: SeatId, isDriver: boolean): void {
    this.localSeat = seat;
    this.isDriverSeat = isDriver;
    this.recomputeRestPosition();
    if (!this.activeAction) {
      this.currentHandPos.copy(this.restPos);
    }
  }

  triggerAction(type: HandActionType): void {
    // Yolcu koltuğunda sadece gözlük animasyonu oynar
    if (!this.isDriverSeat && type !== 'sunglasses_on' && type !== 'sunglasses_off') {
      return;
    }
    // Ray-Ban Pilot gözlüğü takma/çıkarma animasyonu yavaş, akıcı ve sinematik (1.55 sn / 1.40 sn)
    const durations: Record<HandActionType, number> = {
      shift: 0.78,
      wiper: 0.66,
      headlight: 0.60,
      mirror: 0.68,
      track: 0.58,
      sunglasses_on: 1.55,
      sunglasses_off: 1.40,
    };

    this.activeAction = {
      type,
      elapsed: 0,
      duration: durations[type],
      overlayTriggered: false,
    };
  }

  update(dt: number, elapsed: number, shiftKnobLocalPos: THREE.Vector3): void {
    const showLeft = this.isDriverSeat && Boolean(this.steeringWheel);
    this.leftHandMount.visible = showLeft;
    this.leftArmRig.root.visible = showLeft;

    const isGlassesAction =
      this.activeAction?.type === 'sunglasses_on' || this.activeAction?.type === 'sunglasses_off';
    const showRight = this.isDriverSeat || isGlassesAction;
    this.rightHandRoot.visible = showRight;
    this.rightArmRig.root.visible = showRight;

    const eye = SEAT_EYE_POSITIONS[this.localSeat];

    // 1. Sol IK kol (sürücünün sol omzundan Blender'daki LeftWristSocket noktasına sıfır kesikle bağlanır!)
    if (showLeft && this.steeringWheel) {
      this.cockpitRoot.updateMatrixWorld(true);
      this.tmpInvCockpit.copy(this.cockpitRoot.matrixWorld).invert();
      if (this.leftWristSocket) {
        this.leftWristSocket.getWorldPosition(this.tmpLeftWristWorld);
      } else {
        this.tmpLeftWristWorld.set(-0.074, -0.086, 0.143);
        this.leftHandMount.localToWorld(this.tmpLeftWristWorld);
      }
      this.tmpLeftWristLocal.copy(this.tmpLeftWristWorld).applyMatrix4(this.tmpInvCockpit);

      this.tmpLeftShoulder.set(eye.x - 0.21, eye.y - 0.28, eye.z + 0.09);
      this.solveTwoBoneArm(this.leftArmRig, this.tmpLeftShoulder, this.tmpLeftWristLocal, -1);
    }

    if (!showRight) return;

    const breathX = Math.sin(elapsed * 1.45) * 0.004;
    const breathY = Math.cos(elapsed * 1.9) * 0.0045;

    this.tmpTarget.set(this.restPos.x + breathX, this.restPos.y + breathY, this.restPos.z);
    let targetRoll = 0.08;
    let targetPitch = -0.18;
    let showHeldGlasses = false;

    if (this.activeAction) {
      this.activeAction.elapsed += dt;
      const u = Math.min(1, this.activeAction.elapsed / this.activeAction.duration);

      const reachWeight = this.smoothReachCurve(u);
      const goal = this.getActionTarget(this.activeAction.type, shiftKnobLocalPos, u);

      if (this.activeAction.type === 'sunglasses_on') {
        // 0..0.58: yavaş, stil sahibi kavisle pilot gözlüğü göze kaldır -> 0.58..0.74: buruna oturt -> 0.74..1.0: el sakinçe iner
        let liftT = 0;
        if (u < 0.58) {
          liftT = this.easeInOutCubic(u / 0.58);
        } else if (u < 0.72) {
          liftT = 1.0;
        } else {
          liftT = this.easeInOutCubic(Math.max(0, 1 - (u - 0.72) / 0.28));
        }
        this.tmpTarget.lerpVectors(this.restPos, goal, liftT);
        this.tmpTarget.y += Math.sin(liftT * Math.PI) * 0.048;
        targetPitch = -0.18 + liftT * 0.52;
        targetRoll = 0.08 - liftT * 0.20;
        showHeldGlasses = u < 0.68;

        if (u >= 0.62 && !this.activeAction.overlayTriggered) {
          this.activeAction.overlayTriggered = true;
          this.onSunglassesOverlaySync?.(true);
        }
      } else if (this.activeAction.type === 'sunglasses_off') {
        // 0..0.34: el göze gider -> 0.34..0.46: gözlüğü nazikçe çıkar -> 0.46..1.0: yavaşça indir
        let liftT = 0;
        if (u < 0.34) {
          liftT = this.easeInOutCubic(u / 0.34);
        } else if (u < 0.46) {
          liftT = 1.0;
        } else {
          liftT = this.easeInOutCubic(Math.max(0, 1 - (u - 0.46) / 0.54));
        }
        this.tmpTarget.lerpVectors(this.restPos, goal, liftT);
        this.tmpTarget.y += Math.sin(liftT * Math.PI) * 0.042;
        targetPitch = -0.18 + liftT * 0.52;
        targetRoll = 0.08 - liftT * 0.20;
        showHeldGlasses = u >= 0.34 && u < 0.94;

        if (u >= 0.36 && !this.activeAction.overlayTriggered) {
          this.activeAction.overlayTriggered = true;
          this.onSunglassesOverlaySync?.(false);
        }
      } else {
        this.tmpTarget.lerpVectors(this.restPos, goal, reachWeight);
        if (this.activeAction.type === 'shift') {
          targetPitch = -0.18 - reachWeight * 0.24;
          targetRoll = 0.08 + reachWeight * 0.12;
        } else if (this.activeAction.type === 'wiper' || this.activeAction.type === 'headlight') {
          targetPitch = -0.18 + reachWeight * 0.22;
          targetRoll = 0.08 - reachWeight * 0.28;
        } else if (this.activeAction.type === 'mirror') {
          targetPitch = -0.18 + reachWeight * 0.55;
        }
      }

      if (u >= 1) {
        if (this.activeAction.type === 'sunglasses_on' && !this.activeAction.overlayTriggered) {
          this.onSunglassesOverlaySync?.(true);
        } else if (this.activeAction.type === 'sunglasses_off' && !this.activeAction.overlayTriggered) {
          this.onSunglassesOverlaySync?.(false);
        }
        this.activeAction = null;
      }
    }

    const follow = 1 - Math.exp(-(isGlassesAction ? 10.5 : 16) * dt);
    this.currentHandPos.lerp(this.tmpTarget, follow);
    this.rightHandRoot.position.copy(this.currentHandPos);
    this.heldSunglasses.visible = showHeldGlasses;

    // 2. Sağ el yönelimi ve sağ IK kol (sağ omuz -> dirsek -> Blender RightWristSocket tam bağlı!)
    this.tmpShoulder.set(eye.x + 0.21, eye.y - 0.28, eye.z + 0.09);
    this.tmpDir.subVectors(this.tmpShoulder, this.currentHandPos);
    const yawBack = Math.atan2(this.tmpDir.x, this.tmpDir.z);
    this.rightHandRoot.rotation.set(targetPitch, yawBack * 0.42, targetRoll);

    this.rightHandRoot.updateMatrixWorld(true);
    if (!showLeft) {
      this.cockpitRoot.updateMatrixWorld(true);
      this.tmpInvCockpit.copy(this.cockpitRoot.matrixWorld).invert();
    }
    if (this.rightWristSocket) {
      this.rightWristSocket.getWorldPosition(this.tmpRightWristWorld);
      this.tmpRightWristLocal.copy(this.tmpRightWristWorld).applyMatrix4(this.tmpInvCockpit);
    } else {
      this.tmpRightWristLocal
        .copy(this.currentHandPos)
        .addScaledVector(this.tmpDir.normalize(), 0.125);
    }
    this.solveTwoBoneArm(this.rightArmRig, this.tmpShoulder, this.tmpRightWristLocal, 1);
  }

  /**
   * 2-kemikli analitik IK çözücü (Kosinüs Teoremi):
   * Omuzdan bileğe doğru üst kol + dirsek + ön kol ceket manşetini sıfır kopma ile yerleştirir.
   */
  private solveTwoBoneArm(
    rig: IkArmRig,
    shoulder: THREE.Vector3,
    wrist: THREE.Vector3,
    sideSign: -1 | 1,
  ): void {
    const upperLen = 0.30;
    const lowerLen = 0.28;

    this.tmpDir.subVectors(wrist, shoulder);
    const rawDist = this.tmpDir.length();
    const dist = Math.max(0.14, Math.min(upperLen + lowerLen - 0.015, rawDist));
    this.tmpDir.divideScalar(Math.max(0.0001, rawDist));

    // Dirsek doğal olarak hafif dışa (kapı/konsola doğru) ve aşağı doğru bükülür
    this.tmpBend.set(sideSign * 0.52, -0.82, 0.22).normalize();
    // tmpDir'e dik bükülme yönü (Gram-Schmidt)
    const dot = this.tmpBend.dot(this.tmpDir);
    this.tmpSide.copy(this.tmpBend).addScaledVector(this.tmpDir, -dot);
    if (this.tmpSide.lengthSq() < 0.001) {
      this.tmpSide.set(sideSign, -1, 0).normalize();
    } else {
      this.tmpSide.normalize();
    }

    const cosA = (upperLen * upperLen + dist * dist - lowerLen * lowerLen) / (2 * upperLen * dist);
    const clampedCos = Math.max(-1, Math.min(1, cosA));
    const sinA = Math.sqrt(Math.max(0, 1 - clampedCos * clampedCos));

    this.tmpElbow
      .copy(shoulder)
      .addScaledVector(this.tmpDir, upperLen * clampedCos)
      .addScaledVector(this.tmpSide, upperLen * sinA);

    this.placeCylinderBetween(rig.upperMesh, shoulder, this.tmpElbow);
    rig.elbowMesh.position.copy(this.tmpElbow);
    this.placeCylinderBetween(rig.forearmMesh, this.tmpElbow, wrist);

    // Bilek eklemini Blender ceket manşetinin tam içine oturt (sıfır yarık)
    rig.cuffMesh.position.copy(wrist);
  }

  private placeCylinderBetween(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    this.tmpMid.addVectors(a, b).multiplyScalar(0.5);
    this.tmpDir.subVectors(b, a);
    const len = Math.max(0.02, this.tmpDir.length());
    this.tmpDir.divideScalar(len);
    mesh.position.copy(this.tmpMid);
    this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpDir);
    mesh.quaternion.copy(this.tmpQuat);
    mesh.scale.set(1, len, 1);
  }

  private recomputeRestPosition(): void {
    const eye = SEAT_EYE_POSITIONS[this.localSeat];
    const driverX = this.steeringSide === 'left' ? -0.52 : 0.52;
    if (this.isDriverSeat) {
      this.restPos.set(driverX + 0.28, 0.72, 0.02);
    } else {
      this.restPos.set(eye.x + 0.20, eye.y - 0.42, eye.z - 0.14);
    }
  }

  private getActionTarget(
    type: HandActionType,
    shiftKnobLocalPos: THREE.Vector3,
    u: number,
  ): THREE.Vector3 {
    const driverX = this.steeringSide === 'left' ? -0.52 : 0.52;
    const eye = SEAT_EYE_POSITIONS[this.localSeat];
    switch (type) {
      case 'shift':
        return new THREE.Vector3(
          shiftKnobLocalPos.x + 0.008,
          shiftKnobLocalPos.y + 0.045,
          shiftKnobLocalPos.z + 0.015,
        );
      case 'wiper':
        return new THREE.Vector3(driverX + 0.195, 0.925 + Math.sin(u * Math.PI * 2) * 0.018, -0.39);
      case 'headlight':
        return new THREE.Vector3(driverX - 0.15, 0.92, -0.39);
      case 'mirror':
        return new THREE.Vector3(0.04, 1.32, -0.40);
      case 'track':
        return new THREE.Vector3(0.03, 1.02, -0.28);
      case 'sunglasses_on':
      case 'sunglasses_off':
        return new THREE.Vector3(eye.x + 0.032, eye.y - 0.032, eye.z - 0.21);
    }
  }

  private smoothReachCurve(u: number): number {
    if (u < 0.32) return this.easeInOutCubic(u / 0.32);
    if (u < 0.64) return 1.0;
    return this.easeInOutCubic(1 - (u - 0.64) / 0.36);
  }

  private easeInOutCubic(t: number): number {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  private buildFallbackHands(): void {
    const leftPalm = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), this.skinMat);
    leftPalm.scale.set(0.65, 1.0, 0.55);
    leftPalm.position.set(-0.018, 0, 0.008);
    this.leftHandSlot.add(leftPalm);

    const rightPalm = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), this.skinMat);
    rightPalm.scale.set(0.92, 0.42, 1.0);
    this.rightHandSlot.add(rightPalm);
  }

  private setupHeldSunglasses(): void {
    const aviator = createRayBanAviatorMesh(1.04);
    this.heldSunglasses.add(aviator);
    this.heldSunglasses.position.set(-0.044, 0.018, -0.056);
    this.heldSunglasses.rotation.set(0.12, 0.05, 0.0);
    this.heldSunglasses.visible = false;
    this.rightForearmPivot.add(this.heldSunglasses);
  }
}

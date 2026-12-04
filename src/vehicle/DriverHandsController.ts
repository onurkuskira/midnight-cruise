import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SEAT_EYE_POSITIONS } from '../shared/constants.ts';
import type { SeatId, SteeringSide } from '../shared/types.ts';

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

/**
 * Birinci şahıs sürücü elleri ve 3B güneş gözlüğü takma/çıkarma animasyon yöneticisi:
 * - Blender 5.3.0 Subdivision-Surface anatomik 3B eller (`driver_hand_left.glb` & `driver_hand_right.glb`) kullanır.
 * - Sürücünün SOL eli direksiyon simidini (9:30 hizası) doğal şekilde kavrar ve simitle birlikte döner.
 * - Sürücünün SAĞ eli boştadır (konsol/diz kenarında dinlenir); vites değişimi, silecek, far,
 *   ayna veya güneş gözlüğü tetiklendiğinde sağ el akıcı 3B yay hareketiyle hedefe uzanır.
 * - Gözlük takma/çıkarma animasyonu yolcu koltuklarında da yerel kameraya göre çalışır:
 *   sağ el gözlüğü cebinden/aşağıdan çıkarıp göze takar, ardından çerçeveli lens katmanını tetikler.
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

  private steeringSide: SteeringSide = 'left';
  private localSeat: SeatId = 'front-left';
  private isDriverSeat = true;

  private activeAction: ActiveHandAction | null = null;
  private onSunglassesOverlaySync?: (wearing: boolean) => void;

  private readonly restPos = new THREE.Vector3();
  private readonly currentHandPos = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpShoulder = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  private readonly skinMat = new THREE.MeshStandardMaterial({
    color: 0xdba98a,
    roughness: 0.56,
    metalness: 0.02,
    fog: false,
  });
  private readonly sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x1b202b,
    roughness: 0.84,
    metalness: 0.04,
    fog: false,
  });

  constructor(cockpitRoot: THREE.Group) {
    this.cockpitRoot = cockpitRoot;
    this.leftHandMount.add(this.leftHandSlot);
    this.rightForearmPivot.add(this.rightHandSlot);
    this.buildFallbackHands();
    this.setupHeldSunglasses();
    this.rightHandRoot.add(this.rightForearmPivot);
    void this.loadSculptedBlenderHands();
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
      const [leftGltf, rightGltf] = await Promise.all([
        this.gltfLoader.loadAsync('/assets/models/driver_hand_left.glb'),
        this.gltfLoader.loadAsync('/assets/models/driver_hand_right.glb'),
      ]);

      calibrate(leftGltf.scene);
      this.leftHandSlot.clear();
      this.leftHandSlot.add(leftGltf.scene);

      calibrate(rightGltf.scene);
      this.rightHandSlot.clear();
      this.rightHandSlot.add(rightGltf.scene);
    } catch {
      // GLB yüklenemezse yedek eller korunur
    }
  }

  setOnSunglassesOverlaySync(cb: (wearing: boolean) => void): void {
    this.onSunglassesOverlaySync = cb;
  }

  attachToCockpit(steeringWheel: THREE.Group, steeringSide: SteeringSide): void {
    this.steeringSide = steeringSide;
    this.steeringWheel = steeringWheel;

    // Sol el doğrudan direksiyon simidinin 9:30 hizasına (R=0.165, tüp r=0.0185) milimetrik oturur
    if (this.leftHandMount.parent) {
      this.leftHandMount.parent.remove(this.leftHandMount);
    }
    this.leftHandMount.position.set(-0.160, 0.040, 0.0);
    this.leftHandMount.rotation.set(0.0, 0.0, -0.24);
    steeringWheel.add(this.leftHandMount);

    // Sağ el kokpit köküne bağlanır; serbestçe vites/silecek/gözlük hedeflerine uzanır
    if (this.rightHandRoot.parent !== this.cockpitRoot) {
      this.cockpitRoot.add(this.rightHandRoot);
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
    const durations: Record<HandActionType, number> = {
      shift: 0.72,
      wiper: 0.62,
      headlight: 0.56,
      mirror: 0.62,
      track: 0.54,
      sunglasses_on: 0.86,
      sunglasses_off: 0.82,
    };

    this.activeAction = {
      type,
      elapsed: 0,
      duration: durations[type],
      overlayTriggered: false,
    };
  }

  update(dt: number, elapsed: number, shiftKnobLocalPos: THREE.Vector3): void {
    // Sol el yalnızca yerel oyuncu sürücü koltuğundayken direksiyonda görünür
    this.leftHandMount.visible = this.isDriverSeat && Boolean(this.steeringWheel);

    const isGlassesAction =
      this.activeAction?.type === 'sunglasses_on' || this.activeAction?.type === 'sunglasses_off';

    // Sağ el: sürücü koltuğunda her zaman boşta görünür; yolcu koltuğunda yalnızca gözlük takarken/çıkarırken görünür
    this.rightHandRoot.visible = this.isDriverSeat || isGlassesAction;
    if (!this.rightHandRoot.visible) return;

    const breathX = Math.sin(elapsed * 1.45) * 0.004;
    const breathY = Math.cos(elapsed * 1.9) * 0.0045;

    this.tmpTarget.set(this.restPos.x + breathX, this.restPos.y + breathY, this.restPos.z);
    let targetRoll = 0.08;
    let targetPitch = -0.18;
    let showHeldGlasses = false;

    if (this.activeAction) {
      this.activeAction.elapsed += dt;
      const u = Math.min(1, this.activeAction.elapsed / this.activeAction.duration);

      // Yumuşak gidiş-bekleyiş-dönüş ağırlığı (0 -> 1 -> 0)
      const reachWeight = this.smoothReachCurve(u);
      const goal = this.getActionTarget(this.activeAction.type, shiftKnobLocalPos, u);

      if (this.activeAction.type === 'sunglasses_on') {
        // 0..0.24: cepten çıkarma, 0.24..0.72: göze kaldırma, 0.72+: çerçeve aktif ve el iniyor
        const liftT = u < 0.72 ? this.easeInOutCubic(Math.min(1, u / 0.62)) : this.easeInOutCubic(Math.max(0, 1 - (u - 0.72) / 0.28));
        this.tmpTarget.lerpVectors(this.restPos, goal, liftT);
        // Göze yaklaşırken doğal yay yüksekliği ekle
        this.tmpTarget.y += Math.sin(liftT * Math.PI) * 0.04;
        targetPitch = -0.18 + liftT * 0.52;
        targetRoll = 0.08 - liftT * 0.22;
        showHeldGlasses = u < 0.70;

        if (u >= 0.66 && !this.activeAction.overlayTriggered) {
          this.activeAction.overlayTriggered = true;
          this.onSunglassesOverlaySync?.(true);
        }
      } else if (this.activeAction.type === 'sunglasses_off') {
        // 0..0.34: el göze gider, 0.34: çerçeve kalkar & 3B gözlük ele geçer, 0.34..1.0: cebe iner
        const liftT = u < 0.36 ? this.easeInOutCubic(u / 0.36) : this.easeInOutCubic(Math.max(0, 1 - (u - 0.36) / 0.64));
        this.tmpTarget.lerpVectors(this.restPos, goal, liftT);
        this.tmpTarget.y += Math.sin(liftT * Math.PI) * 0.035;
        targetPitch = -0.18 + liftT * 0.52;
        targetRoll = 0.08 - liftT * 0.22;
        showHeldGlasses = u >= 0.30 && u < 0.94;

        if (u >= 0.32 && !this.activeAction.overlayTriggered) {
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

    const follow = Math.min(1, dt * 18);
    this.currentHandPos.lerp(this.tmpTarget, follow);
    this.rightHandRoot.position.copy(this.currentHandPos);
    this.heldSunglasses.visible = showHeldGlasses;

    // Ön kolun sürücü/yolcu sağ omzundan doğal olarak uzanması için yönelim hesapla
    const eye = SEAT_EYE_POSITIONS[this.localSeat];
    this.tmpShoulder.set(eye.x + 0.23, eye.y - 0.30, eye.z + 0.08);
    this.tmpDir.subVectors(this.tmpShoulder, this.currentHandPos);
    const yawBack = Math.atan2(this.tmpDir.x, this.tmpDir.z);
    this.rightHandRoot.rotation.set(targetPitch, yawBack * 0.42, targetRoll);
  }

  private recomputeRestPosition(): void {
    const eye = SEAT_EYE_POSITIONS[this.localSeat];
    const driverX = this.steeringSide === 'left' ? -0.52 : 0.52;
    if (this.isDriverSeat) {
      // Sağ el direksiyon dışında, sağ diz / orta konsol kenarında rahat dinlenme pozisyonunda
      this.restPos.set(driverX + 0.28, 0.72, 0.02);
    } else {
      // Yolcu koltuğunda sağ cep / diz hizası (gözlük takarken buradan yükselir)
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
        // Vites topuzunu tam üstten organik biçimde kavra
        return new THREE.Vector3(shiftKnobLocalPos.x + 0.008, shiftKnobLocalPos.y + 0.045, shiftKnobLocalPos.z + 0.015);
      case 'wiper':
        // Sağ silecek kolunun ucuna uzan ve yukarı/aşağı hafifçe tıkla
        return new THREE.Vector3(driverX + 0.195, 0.925 + Math.sin(u * Math.PI * 2) * 0.018, -0.39);
      case 'headlight':
        return new THREE.Vector3(driverX - 0.15, 0.92, -0.39);
      case 'mirror':
        return new THREE.Vector3(0.04, 1.32, -0.40);
      case 'track':
        return new THREE.Vector3(0.03, 1.02, -0.28);
      case 'sunglasses_on':
      case 'sunglasses_off':
        // Tam yerel kamera göz hizasının önüne (gözlüğü burun köprüsüne oturtur)
        return new THREE.Vector3(eye.x + 0.03, eye.y - 0.035, eye.z - 0.20);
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

  /**
   * Blender GLB elleri yüklenene kadar (ilk ~50 ms) minimal yedek el geometrisi.
   */
  private buildFallbackHands(): void {
    const leftPalm = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), this.skinMat);
    leftPalm.scale.set(0.65, 1.0, 0.55);
    leftPalm.position.set(-0.018, 0, 0.008);
    this.leftHandSlot.add(leftPalm);

    const leftArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.22, 6, 10), this.sleeveMat);
    leftArm.rotation.set(1.04, 0, 0.38);
    leftArm.position.set(-0.070, -0.140, 0.165);
    this.leftHandSlot.add(leftArm);

    const rightPalm = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), this.skinMat);
    rightPalm.scale.set(0.92, 0.42, 1.0);
    this.rightHandSlot.add(rightPalm);

    const rightArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.22, 6, 10), this.sleeveMat);
    rightArm.rotation.set(Math.PI / 2 - 0.10, 0, -0.06);
    rightArm.position.set(0.022, -0.024, 0.215);
    this.rightHandSlot.add(rightArm);
  }

  private setupHeldSunglasses(): void {
    // Sağ elin cepten çıkarıp göze taktığı detaylı 3B Wayfarer/Aviator güneş gözlüğü
    this.buildHeldSunglassesMesh();
    this.heldSunglasses.position.set(-0.044, 0.018, -0.058);
    this.heldSunglasses.rotation.set(0.14, 0.06, 0.0);
    this.heldSunglasses.visible = false;
    this.rightForearmPivot.add(this.heldSunglasses);
  }

  private buildHeldSunglassesMesh(): void {
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x161210,
      roughness: 0.24,
      metalness: 0.38,
    });
    const goldBridgeMat = new THREE.MeshStandardMaterial({
      color: 0xd4b270,
      roughness: 0.22,
      metalness: 0.88,
    });
    const lensMat = new THREE.MeshStandardMaterial({
      color: 0x1a1512,
      roughness: 0.08,
      metalness: 0.45,
      transparent: true,
      opacity: 0.84,
    });

    for (const side of [-1, 1]) {
      // Kavisli lens çerçevesi
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0036, 10, 24), frameMat);
      rim.scale.set(1.22, 0.88, 1);
      rim.position.set(side * 0.036, 0, 0);
      this.heldSunglasses.add(rim);

      // Koyu polarize cam lens
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0245, 22), lensMat);
      lens.scale.set(1.20, 0.86, 1);
      lens.position.set(side * 0.036, 0, 0.001);
      this.heldSunglasses.add(lens);

      const lensBack = lens.clone();
      lensBack.rotation.y = Math.PI;
      lensBack.position.z = -0.001;
      this.heldSunglasses.add(lensBack);

      // Gözlük sapları (geriye şakaklara doğru açılmış)
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.006, 0.115), frameMat);
      temple.position.set(side * 0.066, 0.004, 0.056);
      this.heldSunglasses.add(temple);
    }

    // İnce altın burun köprüsü ve üst kaş çıtası
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.004, 0.005), goldBridgeMat);
    bridge.position.set(0, 0.006, 0.002);
    this.heldSunglasses.add(bridge);

    const browBar = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.0032, 0.004), goldBridgeMat);
    browBar.position.set(0, 0.022, 0.002);
    this.heldSunglasses.add(browBar);
  }
}

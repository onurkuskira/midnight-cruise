import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SEAT_EYE_POSITIONS, getDriverSeat } from '../shared/constants.ts';
import type {
  CockpitState,
  PlayerState,
  SeatId,
  SteeringSide,
  VehicleTelemetry,
} from '../shared/types.ts';
import { createRayBanAviatorMesh } from './RayBanAviator.ts';

interface CharacterRig {
  group: THREE.Group;
  head: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  sunglasses: THREE.Object3D;
  targetYaw: number;
  targetPitch: number;
  name: string;
  seat: SeatId;
  colorHex: string;
  isDriverPose: boolean;
  isAmbientNpc: boolean;
  phaseOffset: number;
  usesBlenderGlb: boolean;
}

const SOLO_CHILL_CREW: Array<{ id: string; name: string; seat: SeatId; color: string }> = [
  { id: 'crew-ece', name: 'Ece', seat: 'front-right', color: '#c084fc' },
  { id: 'crew-kaan', name: 'Kaan', seat: 'rear-left', color: '#38bdf8' },
  { id: 'crew-deniz', name: 'Deniz', seat: 'rear-right', color: '#1ed760' },
];

/**
 * 5 Koltuklu Cabrio Kamera & Blender 5.3.0 Karakter Yöneticisi:
 * - Blender'dan dışa aktarılan gerçek Subdivision-Surface oturur insan modelini (/assets/models/character_seated.glb)
 *   yükler; bacaklar, uyluklar, ceket, gömlek, kollar/eller ve anatomik kafa/saç koltuğa kusursuz oturur.
 * - Sürücü koltuğundaki karakter direksiyona uzanır; yolcular rahat duruşla etrafı izler.
 */
export class SeatManager {
  private readonly vehicleRoot: THREE.Group;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly loader = new GLTFLoader();
  private readonly avatars = new Map<string, CharacterRig>();

  private glbTemplate: THREE.Group | null = null;
  private lastPlayersSnapshot: Record<string, PlayerState> = {};
  private lastLocalPlayerId: string | null = null;

  private currentSeat: SeatId = 'front-left';
  private steeringSide: SteeringSide = 'left';
  private soloMode = true;
  private lookYaw = 0;
  private lookPitch = 0;
  private leanFactor = 0;
  private readonly localEyeTmp = new THREE.Vector3();

  constructor(vehicleRoot: THREE.Group, camera: THREE.PerspectiveCamera) {
    this.vehicleRoot = vehicleRoot;
    this.camera = camera;
    void this.preloadBlenderCharacter();
  }

  private async preloadBlenderCharacter(): Promise<void> {
    try {
      const gltf = await this.loader.loadAsync('/assets/models/character_seated.glb');
      this.glbTemplate = gltf.scene;
      // Mevcut tüm avatarları anında gerçek Blender modeline yükselt
      for (const rig of this.avatars.values()) {
        this.vehicleRoot.remove(rig.group);
      }
      this.avatars.clear();
      this.syncPlayers(this.lastPlayersSnapshot, this.lastLocalPlayerId);
    } catch {
      // Yedek hafif procedural avatar sessizce kullanılır
    }
  }

  setLocalSeat(seat: SeatId): void {
    this.currentSeat = seat;
  }

  setSessionContext(steeringSide: SteeringSide, isSolo: boolean): void {
    this.steeringSide = steeringSide;
    this.soloMode = isSolo;
  }

  setLookOffset(yaw: number, pitch: number): void {
    this.lookYaw = yaw;
    this.lookPitch = pitch;
  }

  getJamParticipants(players: Record<string, PlayerState>): PlayerState[] {
    const list = Object.values(players);
    if (!this.soloMode) return list;
    const occupiedSeats = new Set(list.map((p) => p.seat));
    const extras: PlayerState[] = [];
    for (const npc of SOLO_CHILL_CREW) {
      if (occupiedSeats.has(npc.seat)) continue;
      extras.push({
        id: npc.id,
        name: npc.name,
        seat: npc.seat,
        isHost: false,
        avatarColor: npc.color,
        headYaw: 0,
        headPitch: 0,
        handX: 0,
        handY: 0,
      });
    }
    return [...list, ...extras];
  }

  /**
   * 15 Hz pose_update paketlerinde syncPlayers çağırmadan (sıfır Set/Array GC)
   * yalnızca ilgili oyuncunun baş yönelimini O(1) günceller.
   */
  updateAvatarPose(playerId: string, headYaw: number, headPitch: number): void {
    const avatar = this.avatars.get(playerId);
    if (!avatar) return;
    avatar.targetYaw = headYaw;
    avatar.targetPitch = headPitch;
  }

  syncPlayers(players: Record<string, PlayerState>, localPlayerId: string | null): void {
    this.lastPlayersSnapshot = players;
    this.lastLocalPlayerId = localPlayerId;

    const activeIds = new Set<string>();
    const occupiedSeats = new Set<SeatId>();
    const driverSeat = getDriverSeat(this.steeringSide);

    for (const player of Object.values(players)) {
      occupiedSeats.add(player.seat);
      if (player.id === localPlayerId) continue;
      activeIds.add(player.id);
      this.upsertAvatar(
        player.id,
        player.name,
        player.avatarColor,
        player.seat,
        player.seat === driverSeat,
        false,
        player.headYaw,
        player.headPitch,
      );
    }

    if (this.soloMode) {
      for (const npc of SOLO_CHILL_CREW) {
        if (occupiedSeats.has(npc.seat)) continue;
        activeIds.add(npc.id);
        this.upsertAvatar(npc.id, npc.name, npc.color, npc.seat, npc.seat === driverSeat, true, 0, 0);
      }
    }

    for (const [id, avatar] of this.avatars.entries()) {
      if (!activeIds.has(id)) {
        this.vehicleRoot.remove(avatar.group);
        this.avatars.delete(id);
      }
    }
  }

  updateCamera(
    dt: number,
    elapsed: number,
    telemetry: VehicleTelemetry,
    localPlayerId: string | null,
    cockpit: CockpitState,
  ): void {
    const headSmooth = Math.min(1, dt * 8);
    for (const [id, avatar] of this.avatars.entries()) {
      let targetYaw = avatar.targetYaw;
      let targetPitch = avatar.targetPitch;

      if (avatar.isAmbientNpc) {
        const p = elapsed * 0.34 + avatar.phaseOffset;
        // Viraj yönüne doğal bakış + sakin gece sürüşü ritmi (robotik sallanma yok)
        const curveGlance = -telemetry.steeringAngle * 0.24;
        targetYaw = curveGlance + Math.sin(p) * 0.22 + Math.sin(p * 0.41) * 0.12;
        targetPitch = Math.sin(elapsed * 2.4 + avatar.phaseOffset) * 0.025 + 0.015;
      }

      avatar.head.rotation.order = 'YXZ';
      avatar.head.rotation.y += (targetYaw - avatar.head.rotation.y) * headSmooth;
      avatar.head.rotation.x += (targetPitch - avatar.head.rotation.x) * headSmooth;

      // Blender modelinde kollar varsayılan olarak öne (diz üstüne) doğal eğik pozisyondadır!
      if (avatar.isDriverPose) {
        avatar.leftArm.rotation.x = 0.44 + telemetry.steeringAngle * 0.12;
        avatar.rightArm.rotation.x = 0.42 - telemetry.steeringAngle * 0.12;
      } else {
        const chillBreath = Math.sin(elapsed * 1.2 + avatar.phaseOffset) * 0.016;
        avatar.leftArm.rotation.x = 0.06 + chillBreath;
        avatar.rightArm.rotation.x = 0.06 - chillBreath;
      }

      avatar.sunglasses.visible = Boolean(
        cockpit.sunglassesWearing?.[id] || cockpit.sunglassesWearerId === id,
      );

      // Diğer oyuncular camdan sarktığında 3B gövdelerini de yana doğru eğ (gerçekçi sosyal görünüm!)
      const avatarLeaning = Boolean(cockpit.leaningOut[id]);
      const sideSign =
        avatar.seat === 'front-left' || avatar.seat === 'rear-left'
          ? -1
          : avatar.seat === 'front-right' || avatar.seat === 'rear-right'
            ? 1
            : 0;
      const targetRoll = avatarLeaning ? -sideSign * 0.24 : 0;
      avatar.group.rotation.z += (targetRoll - avatar.group.rotation.z) * Math.min(1, dt * 6);
    }

    // Aracı gerçek 3D dünya konumuna ve yol eğimi + süspansiyon açısına oturt
    this.vehicleRoot.position.set(telemetry.worldX, telemetry.worldY, telemetry.worldZ);
    this.vehicleRoot.rotation.order = 'YXZ';
    this.vehicleRoot.rotation.y = telemetry.worldYaw;
    this.vehicleRoot.rotation.x = telemetry.slopePitch + telemetry.bodyPitch;
    this.vehicleRoot.rotation.z = telemetry.bodyRoll;
    this.vehicleRoot.updateMatrixWorld(true);

    const base = SEAT_EYE_POSITIONS[this.currentSeat];
    const canLean =
      this.currentSeat !== 'rear-center' && Boolean(cockpit.windowsOpen[this.currentSeat]);
    const isLeaning = canLean && Boolean(localPlayerId && cockpit.leaningOut[localPlayerId]);
    const isHoldingHandle = Boolean(localPlayerId && cockpit.holdingHandle[localPlayerId]);

    this.leanFactor += ((isLeaning ? 1 : 0) - this.leanFactor) * Math.min(1, dt * 6.5);

    let sideSign = 0;
    if (this.currentSeat === 'front-left' || this.currentSeat === 'rear-left') sideSign = -1;
    if (this.currentSeat === 'front-right' || this.currentSeat === 'rear-right') sideSign = 1;

    const speedNorm = Math.min(1, telemetry.speedKmh / 120);
    const leanX = sideSign * 0.44 * this.leanFactor;
    const leanY = 0.045 * this.leanFactor + Math.sin(elapsed * 4.2) * 0.008 * this.leanFactor * speedNorm;
    const roadBob =
      (Math.sin(elapsed * 5.8) * 0.0034 + Math.sin(elapsed * 11.4) * 0.0016) * speedNorm;
    const handleOffsetY = isHoldingHandle ? 0.025 : 0;

    const accelPullZ = telemetry.bodyPitch * 0.72;
    const turnSwayX = -telemetry.bodyRoll * 0.32;

    this.localEyeTmp
      .set(
        base.x + leanX + turnSwayX,
        base.y + leanY + roadBob + handleOffsetY,
        base.z + accelPullZ,
      )
      .applyMatrix4(this.vehicleRoot.matrixWorld);
    this.camera.position.copy(this.localEyeTmp);

    const isRear =
      this.currentSeat === 'rear-left' ||
      this.currentSeat === 'rear-center' ||
      this.currentSeat === 'rear-right';
    const baseFov = isRear ? 69 : 66;
    // Sarkma sırasında FOV sıçratmasını kaldır + 0.15° eşik ile gereksiz updateProjectionMatrix çağrısını önle
    const targetFov = baseFov + speedNorm * 5.5;
    if (Math.abs(this.camera.fov - targetFov) > 0.15) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 4.0);
      this.camera.updateProjectionMatrix();
    }

    const basePitch = isRear ? -0.05 : -0.078;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = telemetry.worldYaw + this.lookYaw;
    this.camera.rotation.x =
      basePitch + telemetry.slopePitch + telemetry.bodyPitch * 0.55 + this.lookPitch;
    this.camera.rotation.z = telemetry.bodyRoll * 0.45 - sideSign * 0.055 * this.leanFactor;
  }

  private upsertAvatar(
    id: string,
    name: string,
    colorHex: string,
    seat: SeatId,
    isDriverPose: boolean,
    isAmbientNpc: boolean,
    headYaw: number,
    headPitch: number,
  ): void {
    let avatar = this.avatars.get(id);
    if (!avatar || avatar.name !== name || (!avatar.usesBlenderGlb && this.glbTemplate !== null)) {
      if (avatar) {
        this.vehicleRoot.remove(avatar.group);
      }
      avatar = this.glbTemplate
        ? this.createFromBlenderGlb(name, colorHex, seat, isDriverPose, isAmbientNpc, id)
        : this.createLightweightFallback(name, colorHex, seat, isDriverPose, isAmbientNpc, id);
      this.avatars.set(id, avatar);
      this.vehicleRoot.add(avatar.group);
    } else if (avatar.group.parent !== this.vehicleRoot) {
      // cockpitBuilder.build() root.clear() çağırdıysa avatarı sahneye yeniden bağla!
      this.vehicleRoot.add(avatar.group);
    }

    const seatCenterX =
      seat === 'front-left' || seat === 'rear-left'
        ? -0.56
        : seat === 'front-right' || seat === 'rear-right'
          ? 0.56
          : 0;
    const isFront = seat.startsWith('front');
    // Blender modelinin tabanı (0,0,0) koltuk minderinin tam üstüne (y=0.58) ve sırtlığa (z=0.22/1.08) oturur
    avatar.group.position.set(seatCenterX, isFront ? 0.58 : 0.6, isFront ? 0.24 : 1.06);
    avatar.seat = seat;
    avatar.isDriverPose = isDriverPose;
    avatar.isAmbientNpc = isAmbientNpc;
    avatar.targetYaw = headYaw;
    avatar.targetPitch = headPitch;
  }

  private createFromBlenderGlb(
    name: string,
    colorHex: string,
    seat: SeatId,
    isDriverPose: boolean,
    isAmbientNpc: boolean,
    id: string,
  ): CharacterRig {
    const group = new THREE.Group();
    const model = this.glbTemplate!.clone(true);

    // Her yolcu / NPC için özgün gece sokak stili kıyafet, saç ve sıcak cilt kalibrasyonu
    const styleHash = Array.from(id).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const jacketPalettes = [0x4b1d2b, 0x263348, 0x23352a, 0x615241, 0x332645];
    const shirtPalettes = [0xe8dfd1, 0xd8dee9, 0x1e222b, 0xcdbca8, 0x2a2f3a];
    const hairPalettes = [0x2c1b12, 0x171412, 0x452a18, 0x1e1b1e, 0x3b281c];

    const jacketTone = new THREE.Color(jacketPalettes[styleHash % jacketPalettes.length]).lerp(
      new THREE.Color(colorHex),
      0.22,
    );
    const shirtTone = new THREE.Color(shirtPalettes[styleHash % shirtPalettes.length]);
    const hairTone = new THREE.Color(hairPalettes[styleHash % hairPalettes.length]);

    model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const srcMat = obj.material;
      if (srcMat instanceof THREE.MeshStandardMaterial) {
        const cloned = srcMat.clone();
        cloned.fog = false;
        cloned.envMapIntensity = 0.55;
        if (cloned.name === 'JacketMat') {
          cloned.color.copy(jacketTone);
          cloned.roughness = 0.78;
        } else if (cloned.name === 'ShirtMat') {
          cloned.color.copy(shirtTone);
          cloned.roughness = 0.86;
        } else if (cloned.name === 'HairMat') {
          cloned.color.copy(hairTone);
          cloned.roughness = 0.62;
        } else if (cloned.name === 'SkinMat') {
          cloned.roughness = 0.54;
        } else if (cloned.name === 'AviatorLensMat') {
          cloned.transparent = true;
          cloned.opacity = 0.84;
          cloned.roughness = 0.06;
          cloned.metalness = 0.34;
          cloned.envMapIntensity = 1.35;
        } else if (cloned.name === 'AviatorGoldMat') {
          cloned.envMapIntensity = 1.4;
        }
        obj.material = cloned;
      }
    });

    group.add(model);

    const head = model.getObjectByName('HeadPivot') ?? new THREE.Group();
    const leftArm = model.getObjectByName('LeftArmPivot') ?? new THREE.Group();
    const rightArm = model.getObjectByName('RightArmPivot') ?? new THREE.Group();

    // Blender 5.3.0'da doğrudan burun köprüsü ve kulaklara hizalı modellenen Ray-Ban RB3025 Pilot gözlüğünü kullan
    let sunglasses: THREE.Object3D | undefined = model.getObjectByName('SunglassesMesh');
    if (!sunglasses) {
      const aviator = createRayBanAviatorMesh(1.12);
      aviator.position.set(0, 0.124, -0.106);
      head.add(aviator);
      sunglasses = aviator;
    }
    sunglasses.visible = false;

    const badge = this.createSpotifyNameTagSprite(name, colorHex);
    badge.position.set(0, 0.9, 0.04);
    group.add(badge);

    const phaseOffset = (id.charCodeAt(id.length - 1) % 7) * 1.13;
    return {
      group,
      head,
      leftArm,
      rightArm,
      sunglasses,
      targetYaw: 0,
      targetPitch: 0,
      name,
      seat,
      colorHex,
      isDriverPose,
      isAmbientNpc,
      phaseOffset,
      usesBlenderGlb: true,
    };
  }

  private createLightweightFallback(
    name: string,
    colorHex: string,
    seat: SeatId,
    isDriverPose: boolean,
    isAmbientNpc: boolean,
    id: string,
  ): CharacterRig {
    const group = new THREE.Group();
    const head = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const sunglasses = new THREE.Group();
    group.add(head, leftArm, rightArm, sunglasses);

    const badge = this.createSpotifyNameTagSprite(name, colorHex);
    badge.position.set(0, 0.9, 0.04);
    group.add(badge);

    const phaseOffset = (id.charCodeAt(id.length - 1) % 7) * 1.13;
    return {
      group,
      head,
      leftArm,
      rightArm,
      sunglasses,
      targetYaw: 0,
      targetPitch: 0,
      name,
      seat,
      colorHex,
      isDriverPose,
      isAmbientNpc,
      phaseOffset,
      usesBlenderGlb: false,
    };
  }

  private createSpotifyNameTagSprite(name: string, accentHex: string): THREE.Sprite {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = 'rgba(18, 18, 18, 0.84)';
    ctx.strokeStyle = '#282828';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(22, 14, 212, 36, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.arc(44, 32, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 20px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 14), 60, 33);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, fog: false }),
    );
    sprite.scale.set(0.28, 0.07, 1);
    return sprite;
  }
}

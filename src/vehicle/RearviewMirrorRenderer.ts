import * as THREE from 'three';

/**
 * Gerçek zamanlı dikiz aynası yansıması için arka kamera ve RenderTarget yönetir.
 * Dünya uzayındaki aracın gerçek konumuna ve yönelimine göre geriye bakar.
 */
export class RearviewMirrorRenderer {
  public readonly renderTarget: THREE.WebGLRenderTarget;
  public readonly rearCamera: THREE.PerspectiveCamera;

  private mirrorGroup: THREE.Object3D | null = null;
  private frameSkip = 0;
  private enabled = false;
  private readonly localPos = new THREE.Vector3(0, 1.38, -0.5);

  constructor() {
    this.renderTarget = new THREE.WebGLRenderTarget(384, 128, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    this.renderTarget.texture.repeat.x = -1;
    this.renderTarget.texture.offset.x = 1;

    this.rearCamera = new THREE.PerspectiveCamera(46, 3.0, 0.15, 240);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  attachToMirror(mirrorGroup: THREE.Object3D): void {
    this.mirrorGroup = mirrorGroup;
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    vehicleRoot: THREE.Object3D,
    mirrorAngleX: number,
    mirrorAngleY: number,
  ): void {
    if (!this.enabled) return;
    this.frameSkip = (this.frameSkip + 1) % 2;
    if (this.frameSkip !== 0) return;

    vehicleRoot.updateMatrixWorld(true);
    const worldPos = this.localPos.clone().applyMatrix4(vehicleRoot.matrixWorld);

    this.rearCamera.position.copy(worldPos);
    this.rearCamera.rotation.order = 'YXZ';
    this.rearCamera.rotation.y = vehicleRoot.rotation.y + Math.PI + mirrorAngleX * 1.4;
    this.rearCamera.rotation.x = -vehicleRoot.rotation.x + 0.03 + mirrorAngleY * 1.2;
    this.rearCamera.rotation.z = 0;

    const prevVisible = this.mirrorGroup?.visible ?? true;
    if (this.mirrorGroup) this.mirrorGroup.visible = false;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderTarget);
    renderer.render(scene, this.rearCamera);
    renderer.setRenderTarget(prevTarget);

    if (this.mirrorGroup) this.mirrorGroup.visible = prevVisible;
  }

  dispose(): void {
    this.renderTarget.dispose();
  }
}

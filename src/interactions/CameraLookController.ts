/**
 * Fare hareketiyle kabin içinde ve dışarıda akıcı serbest kamera bakışı (free-look) sağlar.
 * - Kanvasa tıklandığında Pointer Lock ile sınırsız akıcı etrafa bakış
 * - Pointer Lock dışındayken yalnızca fareye basılı tutup sürüklerken (dragging) döner;
 *   üstteki HUD butonlarına (PERF, SES, MOLA) giderken pasif hover-look kamerayı döndürmez!
 * - Q tuşu veya orta tık ile kamerayı yumuşakça yola hizalama
 */
export class CameraLookController {
  private readonly domElement: HTMLElement;
  private readonly onPointerLockChange?: (locked: boolean, userInitiatedExit: boolean) => void;
  private readonly onTryCockpitInteract?: (
    clientX: number,
    clientY: number,
    pointerLocked: boolean,
  ) => boolean;

  private enabled = false;
  private pointerLocked = false;
  private dragging = false;
  private programmaticUnlock = false;

  private targetYaw = 0;
  private targetPitch = 0;

  public headYaw = 0;
  public headPitch = 0;

  constructor(
    domElement: HTMLElement,
    onPointerLockChange?: (locked: boolean, userInitiatedExit: boolean) => void,
    onTryCockpitInteract?: (clientX: number, clientY: number, pointerLocked: boolean) => boolean,
  ) {
    this.domElement = domElement;
    this.onPointerLockChange = onPointerLockChange;
    this.onTryCockpitInteract = onTryCockpitInteract;

    this.domElement.addEventListener('click', this.onClickCanvas);
    this.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  get isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.dragging = false;
      this.exitPointerLock();
    }
  }

  requestPointerLock(): void {
    if (!this.enabled || this.pointerLocked || !this.domElement.requestPointerLock) return;
    try {
      const res = this.domElement.requestPointerLock() as unknown;
      if (res && typeof (res as Promise<unknown>).catch === 'function') {
        (res as Promise<unknown>).catch(() => {
          // Tarayıcı ESC soğuma süresi veya korumalı iframe durumunda sessizce sürükleme moduna düş
        });
      }
    } catch {
      // Sessizce sürükleme modunda devam et
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.domElement) {
      this.programmaticUnlock = true;
      try {
        document.exitPointerLock();
      } catch {
        this.programmaticUnlock = false;
      }
    }
  }

  recenter(): void {
    this.targetYaw = 0;
    this.targetPitch = 0;
  }

  update(dt: number): void {
    const smooth = Math.min(1, dt * 11);
    this.headYaw += (this.targetYaw - this.headYaw) * smooth;
    this.headPitch += (this.targetPitch - this.headPitch) * smooth;
  }

  dispose(): void {
    this.domElement.removeEventListener('click', this.onClickCanvas);
    this.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  private onClickCanvas = (e: MouseEvent): void => {
    if (!this.enabled) return;
    if (this.onTryCockpitInteract?.(e.clientX, e.clientY, this.pointerLocked)) {
      return;
    }
    this.requestPointerLock();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.button === 1) {
      e.preventDefault();
      this.recenter();
      return;
    }
    if (!this.pointerLocked) {
      this.dragging = true;
    }
  };

  private onPointerUp = (): void => {
    this.dragging = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    // Yalnızca Pointer Lock açıkken veya basılı tutup sürüklerken kamerayı döndür (pasif hover-look YOK!)
    if (!this.pointerLocked && !this.dragging) return;

    const sens = this.pointerLocked ? 0.0026 : 0.0042;
    this.targetYaw = this.clamp(this.targetYaw - e.movementX * sens, -2.25, 2.25);
    this.targetPitch = this.clamp(this.targetPitch - e.movementY * sens, -0.52, 0.68);
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
      return;
    }
    if (e.code === 'KeyQ' && !e.repeat) {
      this.recenter();
    }
  };

  private handlePointerLockChange = (): void => {
    const wasLocked = this.pointerLocked;
    this.pointerLocked = document.pointerLockElement === this.domElement;
    const userInitiatedExit = wasLocked && !this.pointerLocked && !this.programmaticUnlock;
    this.programmaticUnlock = false;
    this.onPointerLockChange?.(this.pointerLocked, userInitiatedExit);
  };

  private clamp(val: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, val));
  }
}

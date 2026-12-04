import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * UnrealBloomPass öncesi tek bir NaN / Inf pikselin 5 mip blur katmanında büyüyerek
 * ekranda dev siyah dikdörtgen oluşturmasını %100 engelleyen hafif güvenlik filtresi.
 */
const NaNSanitizeShader = {
  uniforms: {
    tDiffuse: { value: null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 rgb = c.rgb;
      if (any(isnan(rgb)) || any(isinf(rgb))) {
        rgb = vec3(0.0);
      }
      rgb = clamp(rgb, vec3(0.0), vec3(8.0));
      gl_FragColor = vec4(rgb, clamp(c.a, 0.0, 1.0));
    }
  `,
};

export type FrameCallback = (dt: number, elapsed: number) => void;

// SkyDome yarıçapı 420m, yıldızlar ~390m -> camera.far her modda 520m kalır (gökyüzünde siyah daire kesilmesi ASLA olmaz!)
// Performans modundaki çizim yükü WorldBuilder (320m chunk) + sis yoğunluğu ile azaltılır.
const CAMERA_FAR = 520;

/**
 * Three.js sahne, kamera, ACES tonlama ve ana oyun döngüsünü yönetir.
 * - Varsayılan olarak Performans Modu AÇIK başlar (1.0x pixelRatio, doğrudan tek geçiş render).
 * - EffectComposer & UnrealBloomPass yalnızca Performans Modu kapatıldığında lazy oluşturulur (sıfır başlangıç VRAM yükü).
 */
export class Engine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private readonly callbacks = new Set<FrameCallback>();
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private performanceMode = true;

  constructor(canvas: HTMLCanvasElement) {
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      65,
      window.innerWidth / window.innerHeight,
      0.04,
      CAMERA_FAR,
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.0));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;

    window.addEventListener('resize', this.handleResize);
  }

  get isPerformanceMode(): boolean {
    return this.performanceMode;
  }

  /**
   * Performans Modu (varsayılan AÇIK — iGPU / laptop dostu):
   * - AÇIK: Doğrudan tek geçişli renderer.render(), 1.0x pixelRatio (Bloom/Composer kapalı).
   * - KAPALI: Lazy olarak EffectComposer + UnrealBloomPass oluşturur, 1.5x pixelRatio.
   */
  setPerformanceMode(enabled: boolean): void {
    this.performanceMode = enabled;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, enabled ? 1.0 : 1.5));

    if (!enabled) {
      this.ensurePostProcessing();
    }
    this.handleResize();
  }

  private ensurePostProcessing(): void {
    if (this.composer) return;
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(new ShaderPass(NaNSanitizeShader));

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.4,
      0.52,
      0.74,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());

    this.composer = composer;
    this.bloomPass = bloomPass;
  }

  onUpdate(cb: FrameCallback): () => void {
    this.callbacks.add(cb);
    return () => this.callbacks.delete(cb);
  }

  start(): void {
    if (this.rafId !== null) return;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;
      this.elapsed += dt;

      for (const cb of this.callbacks) {
        cb(dt, this.elapsed);
      }

      if (this.performanceMode || !this.composer) {
        this.renderer.render(this.scene, this.camera);
      } else {
        this.composer.render();
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResize);
    this.composer?.dispose();
    this.renderer.dispose();
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer && this.bloomPass) {
      this.composer.setSize(w, h);
      this.bloomPass.setSize(w, h);
    }
  };
}

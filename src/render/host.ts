// One WebGL renderer for the whole game, with bloom. Modes hand it a scene
// and camera each frame. Draw-call counters accumulate over all passes of a
// frame, so the budget check sees the real cost.
import {
  ACESFilmicToneMapping,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { fitVerticalFov } from './camera';

export const MAX_PIXEL_RATIO = 2;

export interface RenderStats {
  readonly calls: number;
  readonly triangles: number;
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
}

export class RenderHost {
  readonly renderer: WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly observer: ResizeObserver;
  private width = 1;
  private height = 1;
  private lastStats: RenderStats = { calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0 };

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.info.autoReset = false;
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    this.renderer.domElement.className = 'world-canvas';
    container.appendChild(this.renderer.domElement);

    this.composer = new EffectComposer(this.renderer);
    // Placeholder scene/camera until a mode provides its own.
    this.renderPass = new RenderPass(new Scene(), new PerspectiveCamera());
    this.bloom = new UnrealBloomPass(new Vector2(1, 1), 0.9, 0.4, 0.2);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
  }

  get aspect(): number {
    return this.width / this.height;
  }

  setBloom(strength: number): void {
    this.bloom.strength = strength;
  }

  /** Quality profile: pixel ratio and whether the glow pass runs. */
  setProfile(profile: { readonly pixelRatio: number; readonly bloom: boolean }): void {
    if (this.renderer.getPixelRatio() !== profile.pixelRatio) {
      this.renderer.setPixelRatio(profile.pixelRatio);
      this.composer.setPixelRatio(profile.pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
      this.composer.setSize(this.width, this.height);
    }
    this.bloom.enabled = profile.bloom;
  }

  /** Apply the current aspect and a portrait-safe FOV to a camera. */
  fitCamera(camera: PerspectiveCamera, baseFovDeg: number): void {
    const fov = fitVerticalFov(baseFovDeg, this.aspect);
    if (camera.aspect !== this.aspect || camera.fov !== fov) {
      camera.aspect = this.aspect;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  render(scene: Scene, camera: PerspectiveCamera): void {
    this.renderer.info.reset();
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    this.composer.render();
    const info = this.renderer.info;
    this.lastStats = {
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
    };
  }

  /** Clear to the background when no mode is on screen. */
  clear(): void {
    this.renderer.info.reset();
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    const info = this.renderer.info;
    this.lastStats = {
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
    };
  }

  stats(): RenderStats {
    return this.lastStats;
  }

  private resize(): void {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    // Hidden (menus): keep the current targets instead of rebuilding them at 1x1.
    if (width === 0 || height === 0) return;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
  }

  dispose(): void {
    this.observer.disconnect();
    this.composer.dispose();
    this.bloom.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

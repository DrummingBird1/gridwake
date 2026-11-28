// Three.js view of the test arena. Reads the simulation state; never changes it.
import {
  AdditiveBlending,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Float32BufferAttribute,
  FogExp2,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  RingGeometry,
  Scene,
  TorusGeometry,
  type Object3D,
} from 'three';
import { smoothing } from '../../../render/camera';
import { ARENA, type ArenaState } from '../sim/arena-sim';

const BASE_FOV = 55;
const PULSE_VISIBLE_TICKS = 24;
const COLOR_BG = 0x05060f;
const COLOR_GRID = 0x0e3b52;
const COLOR_PLAYER = 0x35f2ff;
const COLOR_DARK = 0x2a1840;
const COLOR_LIT = 0xffb347;

interface BeaconView {
  readonly cap: Mesh<CylinderGeometry, MeshStandardMaterial>;
  lit: boolean;
}

export class ArenaView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(BASE_FOV, 16 / 9, 0.1, 200);
  readonly baseFov = BASE_FOV;
  private readonly player: Group;
  private readonly pulseRing: Mesh<TorusGeometry, MeshBasicMaterial>;
  private readonly beacons: BeaconView[] = [];
  private cameraX = 0;
  private cameraZ = 0;
  private lastRenderTime = -1;

  constructor(state: ArenaState) {
    this.scene.background = new Color(COLOR_BG);
    this.scene.fog = new FogExp2(COLOR_BG, 0.028);

    this.scene.add(new HemisphereLight(0x5a6cff, 0x0a0410, 0.9));
    const key = new DirectionalLight(0xffffff, 1.1);
    key.position.set(6, 14, 8);
    this.scene.add(key);

    const floor = new Mesh(
      new CircleGeometry(ARENA.radius, 64),
      new MeshStandardMaterial({ color: 0x090b18, roughness: 0.85, metalness: 0.1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    this.scene.add(buildGrid(ARENA.radius, 1));

    const rim = new Mesh(
      new RingGeometry(ARENA.radius - 0.15, ARENA.radius, 96),
      new MeshBasicMaterial({ color: 0xff2d95 }),
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.01;
    this.scene.add(rim);

    for (const beacon of state.beacons) {
      const base = new Mesh(
        new CylinderGeometry(ARENA.beaconRadius, ARENA.beaconRadius * 1.15, 1.6, 20),
        new MeshStandardMaterial({ color: 0x1a1d33, roughness: 0.6, metalness: 0.4 }),
      );
      base.position.set(beacon.x, 0.8, -beacon.y);
      const cap = new Mesh(
        new CylinderGeometry(ARENA.beaconRadius * 0.7, ARENA.beaconRadius * 0.7, 0.35, 20),
        new MeshStandardMaterial({ color: COLOR_DARK, emissive: new Color(COLOR_DARK), emissiveIntensity: 0.6 }),
      );
      cap.position.set(beacon.x, 1.78, -beacon.y);
      this.scene.add(base, cap);
      this.beacons.push({ cap, lit: false });
    }

    this.player = new Group();
    const body = new Mesh(
      new OctahedronGeometry(0.5, 0),
      new MeshStandardMaterial({ color: COLOR_PLAYER, emissive: new Color(COLOR_PLAYER), emissiveIntensity: 1.4 }),
    );
    body.position.y = 0.7;
    body.scale.set(1, 1.4, 1);
    const shadow = new Mesh(
      new CircleGeometry(0.55, 24),
      new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    this.player.add(body, shadow);
    this.scene.add(this.player);

    this.pulseRing = new Mesh(
      new TorusGeometry(1, 0.06, 8, 64),
      new MeshBasicMaterial({ color: COLOR_PLAYER, transparent: true, blending: AdditiveBlending, depthWrite: false }),
    );
    this.pulseRing.rotation.x = -Math.PI / 2;
    this.pulseRing.visible = false;
    this.scene.add(this.pulseRing);

    this.cameraX = state.x;
    this.cameraZ = -state.y;
  }

  /** nowSeconds only drives cosmetic smoothing; gameplay comes from the state. */
  update(state: ArenaState, alpha: number, nowSeconds: number, reducedMotion: boolean): void {
    const x = state.prevX + (state.x - state.prevX) * alpha;
    const z = -(state.prevY + (state.y - state.prevY) * alpha);
    this.player.position.set(x, 0, z);
    this.player.rotation.y = Math.atan2(state.facingX, state.facingY);
    const body = this.player.children[0];
    if (body && !reducedMotion) body.rotation.y = nowSeconds * 1.5;

    const dt = this.lastRenderTime < 0 ? 1 : Math.min(0.1, nowSeconds - this.lastRenderTime);
    this.lastRenderTime = nowSeconds;
    const k = smoothing(reducedMotion ? 3 : 6, dt);
    this.cameraX += (x - this.cameraX) * k;
    this.cameraZ += (z - this.cameraZ) * k;
    this.camera.position.set(this.cameraX, 13, this.cameraZ + 11);
    this.camera.lookAt(this.cameraX, 0, this.cameraZ - 1);

    const age = state.pulseAge < 0 ? Infinity : state.pulseAge + alpha;
    if (age <= PULSE_VISIBLE_TICKS) {
      const t = age / PULSE_VISIBLE_TICKS;
      const radius = 0.4 + t * ARENA.pulseRadius;
      this.pulseRing.visible = true;
      this.pulseRing.position.set(x, 0.15, z);
      this.pulseRing.scale.set(radius, radius, 1);
      this.pulseRing.material.opacity = (1 - t) * (reducedMotion ? 0.5 : 0.9);
    } else {
      this.pulseRing.visible = false;
    }

    state.beacons.forEach((beacon, i) => {
      const view = this.beacons[i];
      if (!view || view.lit === beacon.lit) return;
      view.lit = beacon.lit;
      const color = beacon.lit ? COLOR_LIT : COLOR_DARK;
      view.cap.material.color.setHex(color);
      view.cap.material.emissive.setHex(color);
      view.cap.material.emissiveIntensity = beacon.lit ? 2.2 : 0.6;
    });
  }

  dispose(): void {
    disposeTree(this.scene);
    this.scene.clear();
  }
}

function buildGrid(radius: number, spacing: number): LineSegments {
  const positions: number[] = [];
  for (let v = -radius; v <= radius + 1e-6; v += spacing) {
    const half = Math.sqrt(Math.max(0, radius * radius - v * v));
    positions.push(v, 0.005, -half, v, 0.005, half);
    positions.push(-half, 0.005, v, half, 0.005, v);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return new LineSegments(geometry, new LineBasicMaterial({ color: COLOR_GRID }));
}

function disposeTree(root: Object3D): void {
  root.traverse((node) => {
    const mesh = node as Partial<Mesh>;
    mesh.geometry?.dispose();
    const material = mesh.material as Material | Material[] | undefined;
    if (Array.isArray(material)) material.forEach((m) => m.dispose());
    else material?.dispose();
  });
}

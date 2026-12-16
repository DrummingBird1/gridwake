// 3D view of the field calls. The follow camera looks north from behind the
// technician; when a building would hide them it steepens toward an overhead
// view (smoothly), so walls never block the shot. Reads sim state only.
import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { District, Point } from '../../../content/district';
import { buildCity, disposeTree, toWorld, type CityView } from '../../../kit/city';
import { smoothing } from '../../../render/camera';
import { clearCamera, type CameraRig, type Solid3 } from '../../../physics/occlusion';
import { ENEMIES, FIELD, type Enemy, type EnemyKind, type FieldState, type PickupKind } from '../sim/field';

const BG = 0x05060d;
const RIGS: readonly CameraRig[] = [
  { back: 11, height: 17 },
  { back: 8, height: 19 },
  { back: 5, height: 21.5 },
  { back: 2.5, height: 24 },
  { back: 0.6, height: 26 },
];
const PICKUP_COLOR: Readonly<Record<PickupKind, number>> = { armour: 0x5aa8ff, charges: 0xffb347, repair: 0x6dff9a, shard: 0xffe066 };

function buildEnemy(kind: EnemyKind): { group: Group; body: Mesh<BoxGeometry | OctahedronGeometry | CylinderGeometry, MeshStandardMaterial>; marker: Mesh<CylinderGeometry, MeshBasicMaterial> } {
  const group = new Group();
  const color = kind === 'drone' ? 0xff3355 : kind === 'sentry' ? 0xff8a3d : 0xd0306a;
  const material = new MeshStandardMaterial({ color, emissive: new Color(color), emissiveIntensity: 1.1 });
  let body: Mesh<BoxGeometry | OctahedronGeometry | CylinderGeometry, MeshStandardMaterial>;
  if (kind === 'drone') {
    body = new Mesh(new OctahedronGeometry(ENEMIES.drone.radius, 0), material);
    body.position.y = 1.1;
  } else if (kind === 'sentry') {
    body = new Mesh(new CylinderGeometry(0.35, 0.5, 1.9, 8), material);
    body.position.y = 0.95;
    const eye = new Mesh(new BoxGeometry(0.5, 0.18, 0.2), new MeshBasicMaterial({ color: 0xffe0a0 }));
    eye.position.set(0, 1.6, -0.4);
    group.add(eye);
  } else {
    body = new Mesh(new BoxGeometry(1.6, 1.8, 1.4), material);
    body.position.y = 0.9;
    const plate = new Mesh(new BoxGeometry(1.8, 1.4, 0.25), new MeshStandardMaterial({ color: 0x9aa4c0, metalness: 0.8, roughness: 0.3 }));
    plate.position.set(0, 1, -0.8);
    group.add(plate);
  }
  const marker = new Mesh(
    new CylinderGeometry(0.12, 0.12, 30, 6, 1, true),
    new MeshBasicMaterial({ color, transparent: true, opacity: 0.4, blending: AdditiveBlending, depthWrite: false }),
  );
  marker.position.y = 16;
  group.add(body, marker);
  return { group, body, marker };
}

export class FieldView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 16 / 9, 0.5, 400);
  readonly baseFov = 50;
  private readonly city: CityView;
  private readonly player = new Group();
  private readonly aimLine: Mesh<BoxGeometry, MeshBasicMaterial>;
  private readonly enemies = new Map<number, ReturnType<typeof buildEnemy>>();
  private readonly pool = <T extends Mesh>(make: () => T, count: number): T[] =>
    Array.from({ length: count }, () => {
      const mesh = make();
      mesh.visible = false;
      this.scene.add(mesh);
      return mesh;
    });
  private readonly bolts: Array<Mesh<SphereGeometry, MeshBasicMaterial>>;
  private readonly charges: Array<Mesh<SphereGeometry, MeshBasicMaterial>>;
  private readonly blasts: Array<Mesh<SphereGeometry, MeshBasicMaterial>>;
  private readonly flashes: Array<Mesh<BoxGeometry, MeshBasicMaterial>>;
  private readonly pickups: Array<Mesh<OctahedronGeometry, MeshBasicMaterial>> = [];
  private readonly goal: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private readonly runner = new Group();
  private readonly solids: readonly Solid3[];
  private readonly raycaster = new Raycaster();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private camX = 0;
  private camZ = 0;
  private back = RIGS[0]!.back;
  private height = RIGS[0]!.height;
  private lastTime = -1;

  constructor(
    district: District,
    lights: number,
    state: FieldState,
    private readonly markers: boolean,
  ) {
    this.scene.background = new Color(BG);
    this.scene.fog = new FogExp2(BG, 0.011);
    this.scene.add(new HemisphereLight(0x8090e0, 0x181024, 2.2 + lights * 0.6));
    const key = new DirectionalLight(0xc0d0ff, 0.8);
    key.position.set(30, 60, 20);
    this.scene.add(key);
    this.city = buildCity(district, lights);
    this.scene.add(this.city.group);
    this.solids = district.buildings.map((b) => ({ ...b.box, height: b.height }));

    for (const cover of district.plazaCover) {
      const block = new Mesh(
        new BoxGeometry(cover.maxX - cover.minX, 1.1, cover.maxY - cover.minY),
        new MeshStandardMaterial({ color: 0x343d5e, roughness: 0.7 }),
      );
      const [x, z] = toWorld((cover.minX + cover.maxX) / 2, (cover.minY + cover.maxY) / 2);
      block.position.set(x, 0.55, z);
      this.scene.add(block);
    }

    const suit = new Mesh(new CylinderGeometry(0.32, 0.38, 1.3, 12), new MeshStandardMaterial({ color: 0x2a3d66, roughness: 0.5 }));
    suit.position.y = 0.75;
    const visor = new Mesh(new BoxGeometry(0.42, 0.14, 0.2), new MeshBasicMaterial({ color: 0x35f2ff }));
    visor.position.set(0, 1.3, -0.25);
    const pack = new Mesh(new BoxGeometry(0.5, 0.5, 0.25), new MeshBasicMaterial({ color: 0xffb347 }));
    pack.position.set(0, 0.95, 0.3);
    this.player.add(suit, visor, pack);
    this.scene.add(this.player);
    // The runner: a civilian in a hooded coat, a ring that marks the implant, a beam to find them by.
    const coat = new Mesh(new CylinderGeometry(0.3, 0.42, 1.35, 12), new MeshStandardMaterial({ color: 0x4a2140, roughness: 0.6 }));
    coat.position.y = 0.75;
    const hood = new Mesh(new SphereGeometry(0.26, 12, 10), new MeshStandardMaterial({ color: 0x3a1832, roughness: 0.6 }));
    hood.position.y = 1.55;
    const implant = new Mesh(new TorusGeometry(0.36, 0.05, 6, 20), new MeshBasicMaterial({ color: 0xff2d95 }));
    implant.position.y = 1.85;
    implant.rotation.x = Math.PI / 2;
    const beacon = new Mesh(
      new CylinderGeometry(0.25, 0.25, 26, 8, 1, true),
      new MeshBasicMaterial({ color: 0xff2d95, transparent: true, opacity: 0.3, blending: AdditiveBlending, depthWrite: false }),
    );
    beacon.position.y = 14;
    this.runner.add(coat, hood, implant, beacon);
    this.runner.visible = state.runner !== null;
    this.scene.add(this.runner);
    this.aimLine = new Mesh(
      new BoxGeometry(0.06, 0.02, 1),
      new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false }),
    );
    this.aimLine.geometry.translate(0, 0, -0.5);
    this.scene.add(this.aimLine);

    this.bolts = this.pool(() => new Mesh(new SphereGeometry(0.18, 8, 6), new MeshBasicMaterial({ color: 0xffb36b })), 24);
    this.charges = this.pool(() => new Mesh(new SphereGeometry(0.25, 10, 8), new MeshBasicMaterial({ color: 0xffe066 })), 6);
    this.blasts = this.pool(
      () =>
        new Mesh(
          new SphereGeometry(1, 20, 14),
          new MeshBasicMaterial({ color: 0xffc46b, transparent: true, blending: AdditiveBlending, depthWrite: false }),
        ),
      6,
    );
    this.flashes = this.pool(() => {
      const beam = new Mesh(
        new BoxGeometry(0.1, 0.1, 1),
        new MeshBasicMaterial({ color: 0x8ff8ff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
      );
      beam.geometry.translate(0, 0, -0.5);
      return beam;
    }, 16);
    for (const p of state.pickups) {
      const mesh = new Mesh(new OctahedronGeometry(p.kind === 'shard' ? 0.55 : 0.4, 0), new MeshBasicMaterial({ color: PICKUP_COLOR[p.kind] }));
      const [x, z] = toWorld(p.x, p.y);
      mesh.position.set(x, 1, z);
      this.scene.add(mesh);
      this.pickups.push(mesh);
    }
    this.goal = new Mesh(
      new CylinderGeometry(FIELD.extractRadius, FIELD.extractRadius, 60, 24, 1, true),
      new MeshBasicMaterial({ color: 0x6dff9a, transparent: true, opacity: 0.18, blending: AdditiveBlending, depthWrite: false }),
    );
    this.goal.visible = false;
    this.scene.add(this.goal);
    [this.camX, this.camZ] = toWorld(state.x, state.y);
  }

  pointerToGround(nx: number, ny: number): Point | null {
    this.raycaster.setFromCamera(new Vector2(nx * 2 - 1, -(ny * 2 - 1)), this.camera);
    const hit = new Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    return { x: hit.x, y: -hit.z };
  }

  private enemyView(e: Enemy): ReturnType<typeof buildEnemy> {
    let view = this.enemies.get(e.id);
    if (!view) {
      view = buildEnemy(e.kind);
      this.scene.add(view.group);
      this.enemies.set(e.id, view);
    }
    return view;
  }

  update(state: FieldState, alpha: number, now: number, reducedMotion: boolean): void {
    const x = state.prevX + (state.x - state.prevX) * alpha;
    const y = state.prevY + (state.y - state.prevY) * alpha;
    const [wx, wz] = toWorld(x, y);
    this.player.position.set(wx, 0, wz);
    const yaw = Math.atan2(-state.aimX, state.aimY);
    this.player.rotation.y = yaw;
    this.player.visible = reducedMotion || state.health.invulnerable % 6 < 4;
    this.aimLine.position.set(wx, 1, wz);
    this.aimLine.rotation.y = yaw;
    this.aimLine.scale.z = state.weapon === 'beam' ? 8 : 4;

    // Machines: views follow the sim's list; removed machines release their meshes.
    const alive = new Set<number>();
    for (const e of state.enemies) {
      alive.add(e.id);
      const view = this.enemyView(e);
      const ex = e.prevX + (e.x - e.prevX) * alpha;
      const ey = e.prevY + (e.y - e.prevY) * alpha;
      const [px, pz] = toWorld(ex, ey);
      view.group.position.set(px, 0, pz);
      view.group.rotation.y = Math.atan2(-e.facingX, e.facingY);
      const down = e.poweringDown > 0;
      const sink = down ? 1 - e.poweringDown / FIELD.powerDownTicks : 0;
      view.body.position.y = (e.kind === 'drone' ? 1.1 : 0.9) - sink * 0.7;
      if (e.kind === 'drone' && !reducedMotion) view.body.rotation.y = now * 2 + e.id;
      view.body.material.emissiveIntensity = down ? 0.05 : e.chargeLeft > 0 ? 2 : 1.1;
      view.marker.visible = this.markers && !down;
    }
    for (const [id, view] of this.enemies) {
      if (alive.has(id)) continue;
      disposeTree(view.group);
      this.scene.remove(view.group);
      this.enemies.delete(id);
    }

    const placeAll = <T extends Mesh>(meshes: T[], items: ReadonlyArray<{ x: number; y: number; prevX?: number; prevY?: number }>, height: number): void => {
      meshes.forEach((mesh, i) => {
        const item = items[i];
        mesh.visible = item !== undefined;
        if (!item) return;
        const ix = item.prevX !== undefined ? item.prevX + (item.x - item.prevX) * alpha : item.x;
        const iy = item.prevY !== undefined ? item.prevY + (item.y - item.prevY) * alpha : item.y;
        const [px, pz] = toWorld(ix, iy);
        mesh.position.set(px, height, pz);
      });
    };
    placeAll(this.bolts, state.bolts, 1.3);
    placeAll(this.charges, state.thrown, 0.3);
    placeAll(this.blasts, state.blasts, 1);
    this.blasts.forEach((mesh, i) => {
      const blast = state.blasts[i];
      if (!blast) return;
      const t = blast.age / 24;
      mesh.scale.setScalar(FIELD.chargeRadius * (0.3 + 0.7 * t));
      mesh.material.opacity = (1 - t) * (reducedMotion ? 0.35 : 0.7);
    });
    this.flashes.forEach((mesh, i) => {
      const f = state.flashes[i];
      mesh.visible = f !== undefined;
      if (!f) return;
      const [fx, fz] = toWorld(f.fromX, f.fromY);
      const [tx, tz] = toWorld(f.toX, f.toY);
      mesh.position.set(fx, 1, fz);
      mesh.rotation.y = Math.atan2(-(tx - fx), -(tz - fz));
      mesh.scale.z = Math.max(0.01, Math.hypot(tx - fx, tz - fz));
      mesh.material.opacity = 1 - f.age / 7;
    });
    state.pickups.forEach((p, i) => {
      const mesh = this.pickups[i];
      if (!mesh) return;
      mesh.visible = !p.taken;
      mesh.rotation.y = reducedMotion ? 0 : now * 2 + i;
    });
    if (state.runner) {
      const r = state.runner;
      const [rx, rz] = toWorld(r.prevX + (r.x - r.prevX) * alpha, r.prevY + (r.y - r.prevY) * alpha);
      this.runner.position.set(rx, 0, rz);
      // Out of breath: the figure bends over; once reset, the implant ring goes out.
      this.runner.rotation.x = r.status === 'fleeing' ? 0 : 0.35;
      (this.runner.children[2] as Mesh).visible = r.status !== 'reset';
      (this.runner.children[3] as Mesh).visible = r.status !== 'reset';
    }
    const extractOpen = state.objective === 'salvage' && state.shards >= state.shardGoal;
    this.goal.visible = extractOpen;
    if (extractOpen) {
      const [gx, gz] = toWorld(state.extraction.x, state.extraction.y);
      this.goal.position.set(gx, 30, gz);
    }

    // Camera: north-facing follow that steepens when a building is in the way.
    const dt = this.lastTime < 0 ? 1 : Math.min(0.1, Math.max(0, now - this.lastTime));
    this.lastTime = now;
    const { rig } = clearCamera(this.solids, { x, y, z: 1.5 }, { x: 0, y: 1 }, RIGS);
    const r = smoothing(reducedMotion ? 3 : 6, dt);
    this.back += (rig.back - this.back) * r;
    this.height += (rig.height - this.height) * r;
    const k = smoothing(reducedMotion ? 4 : 7, dt);
    this.camX += (wx - this.camX) * k;
    this.camZ += (wz - this.camZ) * k;
    this.camera.position.set(this.camX, this.height, this.camZ + this.back);
    this.camera.lookAt(this.camX, 0, this.camZ - 1);
  }

  dispose(): void {
    this.city.dispose();
    disposeTree(this.scene);
    this.scene.clear();
    this.enemies.clear();
  }
}

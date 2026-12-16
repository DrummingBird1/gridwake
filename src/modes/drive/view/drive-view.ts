// 3D view of every driving mission: the district, the van, traffic, the next
// target as a tall beam, pickups and hazards, a chase target, a ghost, and a
// chase camera that widens with speed and shakes on hard hits (much less with
// reduced motion). Reads simulation state only.
import {
  AdditiveBlending,
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DynamicDrawUsage,
  FogExp2,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphereGeometry,
  SpotLight,
  TorusGeometry,
  Vector3,
} from 'three';
import type { District, Point } from '../../../content/district';
import type { GhostPose } from '../../../game/ghost';
import { buildCity, disposeTree, toWorld, type CityView } from '../../../kit/city';
import { smoothing } from '../../../render/camera';
import { CAR, type CarState } from '../sim/car';
import type { Cell, PowerKind, PowerUp, Ramp } from '../sim/street';
import { TrafficLightsView } from './traffic-lights';

const BG = 0x070a16;
const MAX_TRAFFIC = 16;
const MAX_CELLS = 48;
const MAX_OIL = 10;
const MAX_RAMPS = 6;
const MAX_POWERS = 8;
const MAX_SMOKE = 24;

export interface DriveFrame {
  readonly car: CarState;
  readonly target: Point | null;
  readonly targetIsFinal: boolean;
  readonly targetRadius: number;
  readonly traffic: readonly CarState[];
  readonly chase: CarState | null;
  readonly ghost: GhostPose | null;
  readonly cells: readonly Cell[];
  readonly powers: readonly PowerUp[];
  readonly oil: readonly Point[];
  readonly ramps: readonly Ramp[];
  readonly shield: boolean;
  /** Van integrity 0..1, for smoke. */
  readonly integrity: number;
  /** Simulation tick, for the traffic lights. */
  readonly tick: number;
}

const POWER_COLOR: Readonly<Record<PowerKind, number>> = { shield: 0x5aa8ff, double: 0xffd24a, magnet: 0xc069ff };

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function buildVan(body: number, stripe: number, opacity = 1): Group {
  const transparent = opacity < 1;
  const group = new Group();
  const shell = new Mesh(
    new BoxGeometry(2.1, 0.9, 4.4),
    new MeshStandardMaterial({ color: body, metalness: 0.5, roughness: 0.4, transparent, opacity }),
  );
  shell.position.y = 0.75;
  const cabin = new Mesh(
    new BoxGeometry(1.9, 0.8, 2.2),
    new MeshStandardMaterial({ color: 0x1a1f33, metalness: 0.6, roughness: 0.3, transparent, opacity }),
  );
  cabin.position.set(0, 1.55, 0.4);
  const band = new Mesh(new BoxGeometry(2.15, 0.12, 4.45), new MeshBasicMaterial({ color: stripe, transparent, opacity }));
  band.position.y = 0.95;
  const tail = new Mesh(new BoxGeometry(1.8, 0.2, 0.1), new MeshBasicMaterial({ color: 0xff2d55, transparent, opacity }));
  tail.position.set(0, 0.95, 2.22);
  const head = new Mesh(new BoxGeometry(1.8, 0.18, 0.1), new MeshBasicMaterial({ color: 0xfff2c4, transparent, opacity }));
  head.position.set(0, 0.9, -2.22);
  group.add(shell, cabin, band, tail, head);
  return group;
}

function place(object: Group, car: CarState, alpha: number): void {
  const x = car.prevX + (car.x - car.prevX) * alpha;
  const y = car.prevY + (car.y - car.prevY) * alpha;
  const [wx, wz] = toWorld(x, y);
  object.position.set(wx, car.z, wz);
  object.rotation.y = -lerpAngle(car.prevHeading, car.heading, alpha);
}

export class DriveView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(62, 16 / 9, 0.5, 600);
  baseFov = 62;
  private readonly city: CityView;
  private readonly van: Group;
  private readonly shieldBubble: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly beam: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private readonly ring: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private readonly chaseVan: Group;
  private readonly ghostVan: Group;
  private readonly traffic: InstancedMesh;
  private readonly trafficLights: InstancedMesh;
  private readonly cells: InstancedMesh;
  private readonly oil: InstancedMesh;
  private readonly ramps: InstancedMesh;
  private readonly powers: Array<Mesh<TorusGeometry, MeshBasicMaterial>> = [];
  private readonly smoke: Array<{ mesh: Mesh<SphereGeometry, MeshBasicMaterial>; age: number; life: number; vx: number; vz: number }> = [];
  private smokeIndex = 0;
  private smokeTimer = 0;
  private readonly signals: TrafficLightsView;
  private camYaw = 0;
  private camX = 0;
  private camZ = 0;
  /** The camera stays inside the outer wall, so a start by the wall never looks through it. */
  private readonly camLimit: number;
  private lastTime = -1;
  private shake = 0;
  private readonly matrix = new Matrix4();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3(1, 1, 1);
  private readonly position = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  constructor(district: District, lights: number, frame: DriveFrame, paint: { body: number; stripe: number } = { body: 0x2b3350, stripe: 0x35f2ff }) {
    this.camLimit = district.halfSize - 1.5;
    this.scene.background = new Color(BG);
    this.scene.fog = new FogExp2(BG, 0.0055 - lights * 0.0015);
    this.scene.add(new HemisphereLight(0x8090e0, 0x181024, 2.2 + lights * 0.8));
    const moon = new DirectionalLight(0x9fb4ff, 0.9);
    moon.position.set(-80, 120, 60);
    this.scene.add(moon);
    this.city = buildCity(district, lights);
    this.signals = new TrafficLightsView(this.scene, district);
    this.scene.add(this.city.group);

    this.van = buildVan(paint.body, paint.stripe);
    const lamp = new SpotLight(0xfff0d0, 60, 45, 0.55, 0.5, 1.6);
    lamp.position.set(0, 1.2, -2.0);
    lamp.target.position.set(0, 0, -14);
    this.van.add(lamp, lamp.target);
    this.shieldBubble = new Mesh(
      new SphereGeometry(3, 16, 12),
      new MeshBasicMaterial({ color: POWER_COLOR.shield, transparent: true, opacity: 0.18, blending: AdditiveBlending, depthWrite: false }),
    );
    this.shieldBubble.position.y = 1;
    this.van.add(this.shieldBubble);
    this.scene.add(this.van);

    this.chaseVan = buildVan(0x3a1426, 0xff2d95);
    const chaseBeam = new Mesh(
      new CylinderGeometry(0.5, 0.5, 60, 8, 1, true),
      new MeshBasicMaterial({ color: 0xff2d95, transparent: true, opacity: 0.4, blending: AdditiveBlending, depthWrite: false }),
    );
    chaseBeam.position.y = 30;
    this.chaseVan.add(chaseBeam);
    this.scene.add(this.chaseVan);
    this.ghostVan = buildVan(0x6a8cff, 0xaad4ff, 0.3);
    this.scene.add(this.ghostVan);

    this.beam = new Mesh(
      new CylinderGeometry(0.8, 0.8, 90, 12, 1, true),
      new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false }),
    );
    this.ring = new Mesh(
      new CylinderGeometry(1, 1, 3, 40, 1, true),
      new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.25, blending: AdditiveBlending, depthWrite: false }),
    );
    this.scene.add(this.beam, this.ring);

    const trafficBody = new BoxGeometry(2, 1.3, 4.2);
    trafficBody.translate(0, 0.85, 0);
    this.traffic = new InstancedMesh(trafficBody, new MeshStandardMaterial({ color: 0x4a536f, metalness: 0.4, roughness: 0.5 }), MAX_TRAFFIC);
    const lightBar = new BoxGeometry(1.7, 0.18, 0.1);
    lightBar.translate(0, 0.95, 2.13);
    this.trafficLights = new InstancedMesh(lightBar, new MeshBasicMaterial({ color: 0xff3355 }), MAX_TRAFFIC);
    this.cells = new InstancedMesh(new OctahedronGeometry(0.55, 0), new MeshBasicMaterial({ color: 0x5ef7ff }), MAX_CELLS);
    const oilGeometry = new CircleGeometry(3.6, 24);
    oilGeometry.rotateX(-Math.PI / 2);
    this.oil = new InstancedMesh(oilGeometry, new MeshStandardMaterial({ color: 0x05060a, roughness: 0.05, metalness: 0.9 }), MAX_OIL);
    const rampGeometry = new BoxGeometry(7, 0.6, 5);
    rampGeometry.translate(0, 0.3, 0);
    this.ramps = new InstancedMesh(
      rampGeometry,
      new MeshStandardMaterial({ color: 0x6a4a12, emissive: new Color(0xffa62e), emissiveIntensity: 0.4 }),
      MAX_RAMPS,
    );
    for (const mesh of [this.traffic, this.trafficLights, this.cells, this.oil, this.ramps]) {
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    for (let i = 0; i < MAX_POWERS; i++) {
      const power = new Mesh(new TorusGeometry(0.8, 0.22, 8, 20), new MeshBasicMaterial({ color: 0xffffff }));
      power.visible = false;
      this.scene.add(power);
      this.powers.push(power);
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      const puff = new Mesh(
        new SphereGeometry(0.6, 8, 6),
        new MeshBasicMaterial({ color: 0x2a2a33, transparent: true, opacity: 0, depthWrite: false }),
      );
      puff.visible = false;
      this.scene.add(puff);
      this.smoke.push({ mesh: puff, age: 0, life: 1, vx: 0, vz: 0 });
    }
    this.layoutStatic(frame);

    const [x, z] = toWorld(frame.car.x, frame.car.y);
    this.camX = x;
    this.camZ = z;
    this.camYaw = -frame.car.heading;
  }

  /** Oil and ramps never move: place them once. */
  private layoutStatic(frame: DriveFrame): void {
    frame.oil.slice(0, MAX_OIL).forEach((p, i) => {
      const [x, z] = toWorld(p.x, p.y);
      this.oil.setMatrixAt(i, this.matrix.makeTranslation(x, 0.03, z));
    });
    this.oil.count = Math.min(MAX_OIL, frame.oil.length);
    this.oil.instanceMatrix.needsUpdate = true;
    frame.ramps.slice(0, MAX_RAMPS).forEach((ramp, i) => {
      const [x, z] = toWorld(ramp.x, ramp.y);
      this.quaternion.setFromAxisAngle(this.up, -ramp.heading);
      this.matrix.compose(this.position.set(x, 0, z), this.quaternion, this.scale);
      this.ramps.setMatrixAt(i, this.matrix);
    });
    this.ramps.count = Math.min(MAX_RAMPS, frame.ramps.length);
    this.ramps.instanceMatrix.needsUpdate = true;
  }

  /** Kick the camera after a hit. Strength 0..1; reduced motion keeps 30%. */
  bump(strength: number, reducedMotion: boolean): void {
    this.shake = Math.max(this.shake, strength * (reducedMotion ? 0.3 : 1));
  }

  update(frame: DriveFrame, alpha: number, now: number, reducedMotion: boolean): void {
    const car = frame.car;
    this.signals.update(frame.tick);
    place(this.van, car, alpha);
    this.van.rotation.z = car.drifting && car.z === 0 ? Math.max(-0.08, Math.min(0.08, car.slip * Math.sign(car.speed) * 0.2)) : 0;
    this.shieldBubble.visible = frame.shield;

    const target = frame.target;
    this.beam.visible = this.ring.visible = target !== null;
    if (target) {
      const [tx, tz] = toWorld(target.x, target.y);
      this.beam.position.set(tx, 45, tz);
      this.ring.position.set(tx, 1.5, tz);
      this.ring.scale.set(frame.targetRadius, 1, frame.targetRadius);
      const color = frame.targetIsFinal ? 0xffb347 : 0x35f2ff;
      this.beam.material.color.setHex(color);
      this.ring.material.color.setHex(color);
      this.ring.material.opacity = reducedMotion ? 0.3 : 0.25 + 0.12 * Math.sin(now * 4);
    }

    this.chaseVan.visible = frame.chase !== null;
    if (frame.chase) place(this.chaseVan, frame.chase, alpha);
    this.ghostVan.visible = frame.ghost !== null;
    if (frame.ghost) {
      const [gx, gz] = toWorld(frame.ghost.x, frame.ghost.y);
      this.ghostVan.position.set(gx, 0, gz);
      this.ghostVan.rotation.y = -frame.ghost.heading;
    }

    const count = Math.min(MAX_TRAFFIC, frame.traffic.length);
    for (let i = 0; i < count; i++) {
      const other = frame.traffic[i] as CarState;
      const x = other.prevX + (other.x - other.prevX) * alpha;
      const y = other.prevY + (other.y - other.prevY) * alpha;
      const [wx, wz] = toWorld(x, y);
      this.quaternion.setFromAxisAngle(this.up, -lerpAngle(other.prevHeading, other.heading, alpha));
      this.matrix.compose(this.position.set(wx, 0, wz), this.quaternion, this.scale);
      this.traffic.setMatrixAt(i, this.matrix);
      this.trafficLights.setMatrixAt(i, this.matrix);
    }
    this.traffic.count = this.trafficLights.count = count;
    this.traffic.instanceMatrix.needsUpdate = true;
    this.trafficLights.instanceMatrix.needsUpdate = true;

    let shown = 0;
    for (const cell of frame.cells) {
      if (cell.taken || shown >= MAX_CELLS) continue;
      const [x, z] = toWorld(cell.x, cell.y);
      this.quaternion.setFromAxisAngle(this.up, reducedMotion ? 0 : now * 2 + cell.x);
      const bob = reducedMotion ? 0 : Math.sin(now * 3 + cell.y) * 0.2;
      this.matrix.compose(this.position.set(x, 1.2 + bob, z), this.quaternion, this.scale);
      this.cells.setMatrixAt(shown++, this.matrix);
    }
    this.cells.count = shown;
    this.cells.instanceMatrix.needsUpdate = true;

    this.powers.forEach((mesh, i) => {
      const power = frame.powers[i];
      mesh.visible = power !== undefined && !power.taken;
      if (!power || power.taken) return;
      const [x, z] = toWorld(power.x, power.y);
      mesh.position.set(x, 1.4, z);
      mesh.rotation.y = reducedMotion ? 0 : now * 1.5;
      mesh.material.color.setHex(POWER_COLOR[power.kind]);
    });

    // Smoke from a damaged van: grey below 40%, darker and denser below 16%.
    const dt = this.lastTime < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, now - this.lastTime));
    this.lastTime = now;
    if (frame.integrity < 0.4) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = frame.integrity < 0.16 ? 0.05 : 0.12;
        const puff = this.smoke[this.smokeIndex++ % MAX_SMOKE];
        if (puff) {
          puff.age = 0;
          puff.life = 1.2;
          puff.vx = Math.sin(now * 13.7) * 0.5;
          puff.vz = Math.cos(now * 7.3) * 0.5;
          puff.mesh.position.set(this.van.position.x, this.van.position.y + 1.4, this.van.position.z);
          puff.mesh.material.color.setHex(frame.integrity < 0.16 ? 0x3a1a10 : 0x2a2a33);
          puff.mesh.visible = true;
        }
      }
    }
    for (const puff of this.smoke) {
      if (!puff.mesh.visible) continue;
      puff.age += dt;
      const t = puff.age / puff.life;
      if (t >= 1) {
        puff.mesh.visible = false;
        continue;
      }
      puff.mesh.position.x += puff.vx * dt;
      puff.mesh.position.z += puff.vz * dt;
      puff.mesh.position.y += 1.6 * dt;
      puff.mesh.scale.setScalar(1 + t * 2);
      puff.mesh.material.opacity = 0.55 * (1 - t);
    }

    // Chase camera: frame-rate independent smoothing, plus a decaying shake.
    const heading = lerpAngle(car.prevHeading, car.heading, alpha);
    const wx = this.van.position.x;
    const wz = this.van.position.z;
    this.camYaw = lerpAngle(this.camYaw, -heading, smoothing(reducedMotion ? 3 : 5, dt));
    const back = 10.5;
    const k = smoothing(9, dt);
    this.camX += (wx + Math.sin(this.camYaw) * back - this.camX) * k;
    this.camZ += (wz + Math.cos(this.camYaw) * back - this.camZ) * k;
    this.camX = Math.max(-this.camLimit, Math.min(this.camLimit, this.camX));
    this.camZ = Math.max(-this.camLimit, Math.min(this.camLimit, this.camZ));
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const jitter = this.shake * 0.6;
    this.camera.position.set(this.camX + jitter * Math.sin(now * 61.3), 5.2 + car.z * 0.5 + jitter * Math.sin(now * 47.9), this.camZ);
    this.camera.lookAt(wx, 1.4 + car.z * 0.7, wz);
    const speedFraction = Math.min(1.3, Math.abs(car.speed) / CAR.maxSpeed);
    this.baseFov = 60 + (reducedMotion ? 4 : 12) * speedFraction;
  }

  dispose(): void {
    this.city.dispose();
    disposeTree(this.scene);
    this.scene.clear();
  }
}

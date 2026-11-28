// 3D view of the plaza purge: a high follow camera, the technician, drones,
// disconnector beams, and (when the city's mind can see through the implant)
// tall threat markers over every active drone.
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
  Vector2,
  Vector3,
} from 'three';
import type { District } from '../../../content/district';
import { buildCity, disposeTree, toWorld, type CityView } from '../../../kit/city';
import { smoothing } from '../../../render/camera';
import { COMBAT, type CombatState } from '../sim/combat';

const BG = 0x05060d;
const MAX_DRONES = 12;
const MAX_BEAMS = 8;

interface DroneView {
  readonly group: Group;
  readonly body: Mesh<OctahedronGeometry, MeshStandardMaterial>;
  readonly marker: Mesh<CylinderGeometry, MeshBasicMaterial>;
}

export class CombatView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 16 / 9, 0.5, 400);
  readonly baseFov = 50;
  private readonly city: CityView;
  private readonly player = new Group();
  private readonly aimLine: Mesh<BoxGeometry, MeshBasicMaterial>;
  private readonly drones: DroneView[] = [];
  private readonly beams: Array<Mesh<BoxGeometry, MeshBasicMaterial>> = [];
  private readonly raycaster = new Raycaster();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private camX = 0;
  private camZ = 0;
  private lastTime = -1;

  constructor(
    district: District,
    lights: number,
    state: CombatState,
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

    // Cover pieces in the plaza.
    for (const cover of district.plazaCover) {
      const w = cover.maxX - cover.minX;
      const d = cover.maxY - cover.minY;
      const block = new Mesh(new BoxGeometry(w, 1.1, d), new MeshStandardMaterial({ color: 0x232a40, roughness: 0.7 }));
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
    this.aimLine = new Mesh(
      new BoxGeometry(0.06, 0.02, 1),
      new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false }),
    );
    this.aimLine.geometry.translate(0, 0, -0.5);
    this.scene.add(this.aimLine);

    for (let i = 0; i < MAX_DRONES; i++) {
      const group = new Group();
      const body = new Mesh(
        new OctahedronGeometry(COMBAT.enemyRadius, 0),
        new MeshStandardMaterial({ color: 0xff3355, emissive: new Color(0xff3355), emissiveIntensity: 1.2 }),
      );
      body.position.y = 1.1;
      const marker = new Mesh(
        new CylinderGeometry(0.12, 0.12, 30, 6, 1, true),
        new MeshBasicMaterial({ color: 0xff3355, transparent: true, opacity: 0.4, blending: AdditiveBlending, depthWrite: false }),
      );
      marker.position.y = 16;
      group.add(body, marker);
      group.visible = false;
      this.scene.add(group);
      this.drones.push({ group, body, marker });
    }
    for (let i = 0; i < MAX_BEAMS; i++) {
      const beam = new Mesh(
        new BoxGeometry(0.12, 0.12, 1),
        new MeshBasicMaterial({ color: 0x8ff8ff, transparent: true, blending: AdditiveBlending, depthWrite: false }),
      );
      beam.geometry.translate(0, 0, -0.5);
      beam.visible = false;
      this.scene.add(beam);
      this.beams.push(beam);
    }
    [this.camX, this.camZ] = toWorld(state.x, state.y);
  }

  /** Where the pointer (normalized, top-left origin) meets the ground, in sim coordinates. */
  pointerToGround(nx: number, ny: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(new Vector2(nx * 2 - 1, -(ny * 2 - 1)), this.camera);
    const hit = new Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    return { x: hit.x, y: -hit.z };
  }

  update(state: CombatState, alpha: number, now: number, reducedMotion: boolean): void {
    const x = state.prevX + (state.x - state.prevX) * alpha;
    const y = state.prevY + (state.y - state.prevY) * alpha;
    const [wx, wz] = toWorld(x, y);
    this.player.position.set(wx, 0, wz);
    const yaw = Math.atan2(-state.aimX, state.aimY);
    this.player.rotation.y = yaw;
    this.player.visible = state.health.invulnerable % 8 < 5 || reducedMotion;
    this.aimLine.position.set(wx, 1.0, wz);
    this.aimLine.rotation.y = yaw;
    this.aimLine.scale.z = COMBAT.beamRange * 0.5;

    this.drones.forEach((view, i) => {
      const drone = state.drones[i];
      view.group.visible = drone !== undefined;
      if (!drone) return;
      const dx = drone.prevX + (drone.x - drone.prevX) * alpha;
      const dy = drone.prevY + (drone.y - drone.prevY) * alpha;
      const [px, pz] = toWorld(dx, dy);
      view.group.position.set(px, 0, pz);
      const down = drone.poweringDown > 0;
      const sink = down ? 1 - drone.poweringDown / COMBAT.powerDownTicks : 0;
      view.body.position.y = 1.1 - sink * 0.8;
      view.body.rotation.y = reducedMotion ? 0 : now * 2 + i;
      const color = down ? 0x555b70 : drone.health < COMBAT.enemyHealth ? 0xff9a3d : 0xff3355;
      view.body.material.color.setHex(color);
      view.body.material.emissive.setHex(color);
      view.body.material.emissiveIntensity = down ? 0.1 : 1.2;
      view.marker.visible = this.markers && !down;
    });

    this.beams.forEach((beam, i) => {
      const shot = state.beams[i];
      beam.visible = shot !== undefined;
      if (!shot) return;
      const [fx, fz] = toWorld(shot.fromX, shot.fromY);
      const [tx, tz] = toWorld(shot.toX, shot.toY);
      const length = Math.hypot(tx - fx, tz - fz);
      beam.position.set(fx, 1.0, fz);
      beam.rotation.y = Math.atan2(-(tx - fx), -(tz - fz));
      beam.scale.z = Math.max(0.01, length);
      beam.material.opacity = 1 - shot.age / 7;
    });

    const dt = this.lastTime < 0 ? 1 : Math.min(0.1, now - this.lastTime);
    this.lastTime = now;
    const k = smoothing(reducedMotion ? 4 : 7, dt);
    this.camX += (wx - this.camX) * k;
    this.camZ += (wz - this.camZ) * k;
    this.camera.position.set(this.camX, 17, this.camZ + 11);
    this.camera.lookAt(this.camX, 0, this.camZ - 1);
  }

  dispose(): void {
    this.city.dispose();
    disposeTree(this.scene);
    this.scene.clear();
  }
}

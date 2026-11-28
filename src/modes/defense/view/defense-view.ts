// Tactical view of the substation yard: a high, steep camera over the grid,
// the generator, the core, turret pads, pylons and the links that carry power.
// Powered links and turrets glow; dark ones stay dim.
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
} from 'three';
import { disposeTree } from '../../../kit/city';
import { LAYOUT, RULES, YARD_H, YARD_W, type Cell, type DefenseState } from '../sim/defense';

const CELL = 2;
const BG = 0x05070e;
const MAX_ENEMIES = 16;
const MAX_LINKS = 24;
const MAX_SHOTS = 12;
const MAX_PYLONS = RULES.pylonBudget;

export function cellToWorld(x: number, y: number): [number, number] {
  return [(x - YARD_W / 2 + 0.5) * CELL, (y - YARD_H / 2 + 0.5) * CELL];
}

export class DefenseView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(45, 16 / 9, 0.5, 300);
  readonly baseFov = 45;
  private readonly raycaster = new Raycaster();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private readonly cursor: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly turretHeads: Array<Mesh<CylinderGeometry, MeshStandardMaterial>> = [];
  private readonly pylons: Group[] = [];
  private readonly links: Array<Mesh<BoxGeometry, MeshBasicMaterial>> = [];
  private readonly enemies: Array<Mesh<OctahedronGeometry, MeshStandardMaterial>> = [];
  private readonly shots: Array<Mesh<BoxGeometry, MeshBasicMaterial>> = [];
  private readonly core: Mesh<CylinderGeometry, MeshStandardMaterial>;
  private renderedVersion = -1;

  constructor(lights: number) {
    this.scene.background = new Color(BG);
    this.scene.add(new HemisphereLight(0x6070c0, 0x0a0412, 0.9 + lights * 0.4));
    const key = new DirectionalLight(0xd0dcff, 0.9);
    key.position.set(10, 40, 20);
    this.scene.add(key);

    const floor = new Mesh(new PlaneGeometry(YARD_W * CELL, YARD_H * CELL), new MeshStandardMaterial({ color: 0x0c1020, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const gridPositions: number[] = [];
    for (let x = 0; x <= YARD_W; x++) {
      const wx = (x - YARD_W / 2) * CELL;
      gridPositions.push(wx, 0.02, (-YARD_H / 2) * CELL, wx, 0.02, (YARD_H / 2) * CELL);
    }
    for (let y = 0; y <= YARD_H; y++) {
      const wz = (y - YARD_H / 2) * CELL;
      gridPositions.push((-YARD_W / 2) * CELL, 0.02, wz, (YARD_W / 2) * CELL, 0.02, wz);
    }
    const gridGeometry = new BufferGeometry();
    gridGeometry.setAttribute('position', new Float32BufferAttribute(gridPositions, 3));
    this.scene.add(new LineSegments(gridGeometry, new LineBasicMaterial({ color: 0x1b2a44 })));

    for (const b of LAYOUT.blocks) {
      const crate = new Mesh(new BoxGeometry(CELL * 0.9, 1.6, CELL * 0.9), new MeshStandardMaterial({ color: 0x262c44, roughness: 0.7 }));
      const [x, z] = cellToWorld(b.x, b.y);
      crate.position.set(x, 0.8, z);
      this.scene.add(crate);
    }

    const gen = new Mesh(new BoxGeometry(CELL * 0.9, 1.4, CELL * 0.9), new MeshStandardMaterial({ color: 0x3a3020, emissive: new Color(0xffb347), emissiveIntensity: 0.6 }));
    const [gx, gz] = cellToWorld(LAYOUT.generator.x, LAYOUT.generator.y);
    gen.position.set(gx, 0.7, gz);
    this.scene.add(gen);

    this.core = new Mesh(new CylinderGeometry(0.8, 1, 3, 16), new MeshStandardMaterial({ color: 0x1c3b52, emissive: new Color(0x35f2ff), emissiveIntensity: 0.8 }));
    const [cx, cz] = cellToWorld(LAYOUT.core.x, LAYOUT.core.y);
    this.core.position.set(cx, 1.5, cz);
    this.scene.add(this.core);

    for (const pad of LAYOUT.pads) {
      const [px, pz] = cellToWorld(pad.x, pad.y);
      const base = new Mesh(new CylinderGeometry(0.9, 0.9, 0.3, 16), new MeshStandardMaterial({ color: 0x2a3150 }));
      base.position.set(px, 0.15, pz);
      const head = new Mesh(new CylinderGeometry(0.35, 0.5, 1.2, 10), new MeshStandardMaterial({ color: 0x333a55, emissive: new Color(0x000000) }));
      head.position.set(px, 0.9, pz);
      this.scene.add(base, head);
      this.turretHeads.push(head);
    }

    for (let i = 0; i < MAX_PYLONS; i++) {
      const pylon = new Group();
      const post = new Mesh(new CylinderGeometry(0.12, 0.18, 2.2, 6), new MeshStandardMaterial({ color: 0x404a6a }));
      post.position.y = 1.1;
      const lamp = new Mesh(new BoxGeometry(0.35, 0.35, 0.35), new MeshBasicMaterial({ color: 0x35f2ff }));
      lamp.position.y = 2.3;
      pylon.add(post, lamp);
      pylon.visible = false;
      this.scene.add(pylon);
      this.pylons.push(pylon);
    }
    for (let i = 0; i < MAX_LINKS; i++) {
      const link = new Mesh(
        new BoxGeometry(0.08, 0.08, 1),
        new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.8, blending: AdditiveBlending, depthWrite: false }),
      );
      link.geometry.translate(0, 0, -0.5);
      link.visible = false;
      this.scene.add(link);
      this.links.push(link);
    }
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const enemy = new Mesh(new OctahedronGeometry(0.45, 0), new MeshStandardMaterial({ color: 0xff3355, emissive: new Color(0xff3355), emissiveIntensity: 1.1 }));
      enemy.visible = false;
      this.scene.add(enemy);
      this.enemies.push(enemy);
    }
    for (let i = 0; i < MAX_SHOTS; i++) {
      const shot = new Mesh(
        new BoxGeometry(0.1, 0.1, 1),
        new MeshBasicMaterial({ color: 0xfff0a0, transparent: true, blending: AdditiveBlending, depthWrite: false }),
      );
      shot.geometry.translate(0, 0, -0.5);
      shot.visible = false;
      this.scene.add(shot);
      this.shots.push(shot);
    }

    this.cursor = new Mesh(new PlaneGeometry(CELL * 0.95, CELL * 0.95), new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.25, depthWrite: false }));
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.position.y = 0.04;
    const outline = new LineSegments(new EdgesGeometry(this.cursor.geometry), new LineBasicMaterial({ color: 0x35f2ff }));
    this.cursor.add(outline);
    this.scene.add(this.cursor);

    this.camera.position.set(0, 34, 16);
    this.camera.lookAt(0, 0, 1.5);
  }

  pointerToCell(nx: number, ny: number): Cell | null {
    this.raycaster.setFromCamera(new Vector2(nx * 2 - 1, -(ny * 2 - 1)), this.camera);
    const hit = new Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    const x = Math.floor(hit.x / CELL + YARD_W / 2);
    const y = Math.floor(hit.z / CELL + YARD_H / 2);
    return x >= 0 && y >= 0 && x < YARD_W && y < YARD_H ? { x, y } : null;
  }

  update(state: DefenseState, alpha: number, now: number, reducedMotion: boolean): void {
    const [cx, cz] = cellToWorld(state.cursor.x, state.cursor.y);
    this.cursor.position.x = cx;
    this.cursor.position.z = cz;
    const kind = state.cells[state.cursor.y * YARD_W + state.cursor.x];
    const canBuild = kind === 'pylon' || (kind === 'floor' && state.pylons.length < RULES.pylonBudget);
    this.cursor.material.color.setHex(canBuild ? 0x35f2ff : 0xff3355);

    if (state.version !== this.renderedVersion) {
      this.renderedVersion = state.version;
      state.turrets.forEach((turret, i) => {
        const head = this.turretHeads[i];
        if (!head) return;
        head.material.emissive.setHex(turret.powered ? 0x35f2ff : 0x000000);
        head.material.emissiveIntensity = turret.powered ? 1.3 : 0;
      });
      this.pylons.forEach((pylon, i) => {
        const p = state.pylons[i];
        pylon.visible = p !== undefined;
        if (!p) return;
        const [px, pz] = cellToWorld(p.x, p.y);
        pylon.position.set(px, 0, pz);
      });
      this.links.forEach((link, i) => {
        const pair = state.links[i];
        link.visible = pair !== undefined;
        if (!pair) return;
        const [ax, az] = cellToWorld(pair[0] % YARD_W, Math.floor(pair[0] / YARD_W));
        const [bx, bz] = cellToWorld(pair[1] % YARD_W, Math.floor(pair[1] / YARD_W));
        link.position.set(ax, 2.2, az);
        link.rotation.y = Math.atan2(-(bx - ax), -(bz - az));
        link.scale.z = Math.hypot(bx - ax, bz - az);
      });
    }

    this.enemies.forEach((mesh, i) => {
      const enemy = state.enemies[i];
      mesh.visible = enemy !== undefined;
      if (!enemy) return;
      const ex = enemy.prevX + (enemy.x - enemy.prevX) * alpha;
      const ey = enemy.prevY + (enemy.y - enemy.prevY) * alpha;
      const [wx, wz] = cellToWorld(ex, ey);
      mesh.position.set(wx, 0.8, wz);
      mesh.rotation.y = reducedMotion ? 0 : now * 2 + i;
    });
    this.shots.forEach((mesh, i) => {
      const shot = state.shots[i];
      mesh.visible = shot !== undefined;
      if (!shot) return;
      const [fx, fz] = cellToWorld(shot.fromX, shot.fromY);
      const [tx, tz] = cellToWorld(shot.toX, shot.toY);
      mesh.position.set(fx, 1.3, fz);
      mesh.rotation.y = Math.atan2(-(tx - fx), -(tz - fz));
      mesh.scale.z = Math.hypot(tx - fx, tz - fz);
      mesh.material.opacity = 1 - shot.age / (RULES.shotTicks + 1);
    });

    const health = state.core.hp / state.core.max;
    this.core.material.emissive.setHex(health > 0.5 ? 0x35f2ff : health > 0.25 ? 0xffb347 : 0xff3355);
    this.core.material.emissiveIntensity = reducedMotion ? 0.9 : 0.7 + 0.3 * Math.sin(now * 3);
  }

  dispose(): void {
    disposeTree(this.scene);
    this.scene.clear();
  }
}

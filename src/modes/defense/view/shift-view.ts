// Tactical view of a grid shift: a high camera over the yard, light that
// follows the hour (dark blue before dawn, warm at noon, amber at dusk),
// structures that show their state (dark when unpowered, amber when worn,
// grey and slumped when broken), live and dead links, raiders by role, and
// a cursor that previews the selected structure. Reads sim state only.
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
  type Material,
} from 'three';
import { disposeTree } from '../../../kit/city';
import { GRID_RULES, LAYOUT2, SHIFT_H, SHIFT_W, isWorking, type EnemyRole, type ShiftState, type Structure, type StructureKind } from '../sim/grid';

const CELL = 2;
const MAX_LINKS = 64;

export function shiftCell(x: number, y: number): [number, number] {
  return [(x - SHIFT_W / 2 + 0.5) * CELL, (y - SHIFT_H / 2 + 0.5) * CELL];
}

const KIND_COLOR: Readonly<Record<StructureKind, number>> = {
  generator: 0xffb347,
  solar: 0x4a7dff,
  turbine: 0xd8e8ff,
  battery: 0x6dff9a,
  pylon: 0x35f2ff,
  turret: 0x35f2ff,
  core: 0x35f2ff,
};

const ROLE_COLOR: Readonly<Record<EnemyRole, number>> = { runner: 0xff3355, saboteur: 0xff8a3d, tank: 0xd0306a };

interface StructureView {
  readonly group: Group;
  readonly glow: Mesh<BoxGeometry | CylinderGeometry, MeshStandardMaterial>;
  readonly rotor: Group | null;
}

function buildStructure(kind: StructureKind): StructureView {
  const group = new Group();
  const base = new MeshStandardMaterial({ color: 0x2a3150, roughness: 0.7 });
  const glowMaterial = new MeshStandardMaterial({ color: KIND_COLOR[kind], emissive: new Color(KIND_COLOR[kind]), emissiveIntensity: 1 });
  let glow: Mesh<BoxGeometry | CylinderGeometry, MeshStandardMaterial>;
  let rotor: Group | null = null;
  switch (kind) {
    case 'core':
      glow = new Mesh(new CylinderGeometry(0.8, 1, 3, 16), glowMaterial);
      glow.position.y = 1.5;
      break;
    case 'generator': {
      const box = new Mesh(new BoxGeometry(1.8, 1.4, 1.8), base);
      box.position.y = 0.7;
      group.add(box);
      glow = new Mesh(new BoxGeometry(1.9, 0.25, 1.9), glowMaterial);
      glow.position.y = 1.4;
      break;
    }
    case 'solar': {
      glow = new Mesh(new BoxGeometry(1.7, 0.1, 1.7), glowMaterial);
      glow.position.y = 0.9;
      glow.rotation.x = -0.4;
      const post = new Mesh(new CylinderGeometry(0.08, 0.08, 0.9, 6), base);
      post.position.y = 0.45;
      group.add(post);
      break;
    }
    case 'turbine': {
      const mast = new Mesh(new CylinderGeometry(0.1, 0.16, 3, 8), base);
      mast.position.y = 1.5;
      group.add(mast);
      rotor = new Group();
      rotor.position.y = 3;
      for (let i = 0; i < 3; i++) {
        const blade = new Mesh(new BoxGeometry(0.12, 1.3, 0.04), new MeshStandardMaterial({ color: 0xd8e8ff }));
        blade.position.y = 0.65;
        const arm = new Group();
        arm.rotation.z = (i * Math.PI * 2) / 3;
        arm.add(blade);
        rotor.add(arm);
      }
      group.add(rotor);
      glow = new Mesh(new BoxGeometry(0.3, 0.3, 0.3), glowMaterial);
      glow.position.y = 3;
      break;
    }
    case 'battery':
      glow = new Mesh(new BoxGeometry(1.2, 1.2, 1.2), glowMaterial);
      glow.position.y = 0.6;
      break;
    case 'pylon': {
      const post = new Mesh(new CylinderGeometry(0.12, 0.18, 2.2, 6), base);
      post.position.y = 1.1;
      group.add(post);
      glow = new Mesh(new BoxGeometry(0.35, 0.35, 0.35), glowMaterial);
      glow.position.y = 2.3;
      break;
    }
    case 'turret': {
      const pad = new Mesh(new CylinderGeometry(0.9, 0.9, 0.3, 16), base);
      pad.position.y = 0.15;
      group.add(pad);
      glow = new Mesh(new CylinderGeometry(0.35, 0.5, 1.2, 10), glowMaterial);
      glow.position.y = 0.9;
      break;
    }
  }
  group.add(glow);
  return { group, glow, rotor };
}

export class ShiftView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(45, 16 / 9, 0.5, 300);
  readonly baseFov = 45;
  private readonly hemisphere: HemisphereLight;
  private readonly sunLight: DirectionalLight;
  private readonly structures = new Map<number, StructureView>();
  private readonly raiders = new Map<number, Mesh<OctahedronGeometry, MeshStandardMaterial>>();
  private readonly tracers: Array<Mesh<BoxGeometry, MeshBasicMaterial>> = [];
  private readonly links: LineSegments;
  private readonly cursor: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly raycaster = new Raycaster();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private renderedVersion = -1;

  constructor() {
    this.scene.background = new Color(0x05070e);
    this.hemisphere = new HemisphereLight(0x6070c0, 0x0a0412, 1.2);
    this.sunLight = new DirectionalLight(0xfff0d0, 0);
    this.sunLight.position.set(-20, 30, 10);
    this.scene.add(this.hemisphere, this.sunLight);

    const floor = new Mesh(new PlaneGeometry(SHIFT_W * CELL, SHIFT_H * CELL), new MeshStandardMaterial({ color: 0x141a2c, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);
    const grid: number[] = [];
    for (let x = 0; x <= SHIFT_W; x++) grid.push((x - SHIFT_W / 2) * CELL, 0.02, (-SHIFT_H / 2) * CELL, (x - SHIFT_W / 2) * CELL, 0.02, (SHIFT_H / 2) * CELL);
    for (let y = 0; y <= SHIFT_H; y++) grid.push((-SHIFT_W / 2) * CELL, 0.02, (y - SHIFT_H / 2) * CELL, (SHIFT_W / 2) * CELL, 0.02, (y - SHIFT_H / 2) * CELL);
    const gridGeometry = new BufferGeometry();
    gridGeometry.setAttribute('position', new Float32BufferAttribute(grid, 3));
    this.scene.add(new LineSegments(gridGeometry, new LineBasicMaterial({ color: 0x24324e })));
    for (const c of LAYOUT2.crates) {
      const crate = new Mesh(new BoxGeometry(CELL * 0.9, 1.6, CELL * 0.9), new MeshStandardMaterial({ color: 0x3a4360, roughness: 0.7 }));
      const [x, z] = shiftCell(c.x, c.y);
      crate.position.set(x, 0.8, z);
      this.scene.add(crate);
    }

    const linkGeometry = new BufferGeometry();
    linkGeometry.setAttribute('position', new Float32BufferAttribute(new Array(MAX_LINKS * 6).fill(0), 3));
    linkGeometry.setDrawRange(0, 0);
    this.links = new LineSegments(linkGeometry, new LineBasicMaterial({ color: 0x35f2ff }));
    this.links.frustumCulled = false;
    this.scene.add(this.links);

    for (let i = 0; i < 16; i++) {
      const tracer = new Mesh(
        new BoxGeometry(0.1, 0.1, 1),
        new MeshBasicMaterial({ color: 0xfff0a0, transparent: true, blending: AdditiveBlending, depthWrite: false }),
      );
      tracer.geometry.translate(0, 0, -0.5);
      tracer.visible = false;
      this.scene.add(tracer);
      this.tracers.push(tracer);
    }

    this.cursor = new Mesh(
      new PlaneGeometry(CELL * 0.95, CELL * 0.95),
      new MeshBasicMaterial({ color: 0x35f2ff, transparent: true, opacity: 0.25, depthWrite: false }),
    );
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.position.y = 0.04;
    this.cursor.add(new LineSegments(new EdgesGeometry(this.cursor.geometry), new LineBasicMaterial({ color: 0x35f2ff })));
    this.scene.add(this.cursor);

    this.camera.position.set(0, 36, 17);
    this.camera.lookAt(0, 0, 1.5);
  }

  pointerToCell(nx: number, ny: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(new Vector2(nx * 2 - 1, -(ny * 2 - 1)), this.camera);
    const hit = new Vector3();
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    const x = Math.floor(hit.x / CELL + SHIFT_W / 2);
    const y = Math.floor(hit.z / CELL + SHIFT_H / 2);
    return x >= 0 && y >= 0 && x < SHIFT_W && y < SHIFT_H ? { x, y } : null;
  }

  private viewFor(s: Structure): StructureView {
    let view = this.structures.get(s.id);
    if (!view) {
      view = buildStructure(s.kind);
      const [x, z] = shiftCell(s.x, s.y);
      view.group.position.set(x, 0, z);
      this.scene.add(view.group);
      this.structures.set(s.id, view);
    }
    return view;
  }

  update(state: ShiftState, alpha: number, now: number, reducedMotion: boolean): void {
    // Light follows the hour.
    const sun = state.sun;
    const dusk = state.hour > 15 ? Math.min(1, (state.hour - 15) / 4) : 0;
    this.sunLight.intensity = sun * 2.2;
    this.sunLight.color.setRGB(1, 0.9 - dusk * 0.3, 0.8 - dusk * 0.5);
    this.hemisphere.intensity = 0.9 + sun * 0.9;
    (this.scene.background as Color).setRGB(0.02 + sun * 0.08 + dusk * 0.06, 0.03 + sun * 0.1, 0.06 + sun * 0.14);

    const [cx, cz] = shiftCell(state.cursor.x, state.cursor.y);
    this.cursor.position.x = cx;
    this.cursor.position.z = cz;

    // Structures: create on demand, release removed ones, colour by state.
    const alive = new Set<number>();
    for (const s of state.structures) {
      alive.add(s.id);
      const view = this.viewFor(s);
      const broken = s.health <= 0;
      const material = view.glow.material;
      if (broken) {
        material.emissive.setHex(0x000000);
        material.color.setHex(0x3a3f52);
        view.group.rotation.z = 0.25;
      } else {
        view.group.rotation.z = 0;
        const worn = s.condition < GRID_RULES.wornAt;
        const lit = s.powered && isWorking(s);
        material.color.setHex(KIND_COLOR[s.kind]);
        material.emissive.setHex(worn ? 0xff8a3d : KIND_COLOR[s.kind]);
        material.emissiveIntensity = s.repairing > 0 ? 0.4 + 0.4 * Math.sin(now * 8) : lit ? (s.kind === 'battery' ? 0.4 + s.charge / GRID_RULES.battery.capacity : 1.2) : 0.08;
      }
      if (view.rotor && !reducedMotion && isWorking(s)) view.rotor.rotation.z += state.wind * 0.15;
    }
    for (const [id, view] of this.structures) {
      if (alive.has(id)) continue;
      disposeTree(view.group);
      this.scene.remove(view.group);
      this.structures.delete(id);
    }

    if (state.version !== this.renderedVersion) {
      this.renderedVersion = state.version;
      const byId = new Map(state.structures.map((s) => [s.id, s]));
      const positions = this.links.geometry.getAttribute('position') as Float32BufferAttribute;
      let count = 0;
      for (const [a, b] of state.links) {
        if (count >= MAX_LINKS) break;
        const sa = byId.get(a);
        const sb = byId.get(b);
        if (!sa || !sb) continue;
        const [ax, az] = shiftCell(sa.x, sa.y);
        const [bx, bz] = shiftCell(sb.x, sb.y);
        positions.setXYZ(count * 2, ax, 2.2, az);
        positions.setXYZ(count * 2 + 1, bx, 2.2, bz);
        count++;
      }
      positions.needsUpdate = true;
      this.links.geometry.setDrawRange(0, count * 2);
      (this.links.material as LineBasicMaterial).color.setHex(state.unmet > 0 ? 0xff8a3d : 0x35f2ff);
    }

    const present = new Set<number>();
    for (const r of state.raiders) {
      present.add(r.id);
      let mesh = this.raiders.get(r.id);
      if (!mesh) {
        const size = r.role === 'tank' ? 0.75 : r.role === 'saboteur' ? 0.4 : 0.45;
        mesh = new Mesh(new OctahedronGeometry(size, 0), new MeshStandardMaterial({ color: ROLE_COLOR[r.role], emissive: new Color(ROLE_COLOR[r.role]), emissiveIntensity: 1.1 }));
        this.scene.add(mesh);
        this.raiders.set(r.id, mesh);
      }
      const [wx, wz] = shiftCell(r.prevX + (r.x - r.prevX) * alpha, r.prevY + (r.y - r.prevY) * alpha);
      mesh.position.set(wx, 0.8, wz);
      mesh.rotation.y = reducedMotion ? 0 : now * 2 + r.id;
    }
    for (const [id, mesh] of this.raiders) {
      if (present.has(id)) continue;
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
      this.scene.remove(mesh);
      this.raiders.delete(id);
    }
    this.tracers.forEach((mesh, i) => {
      const t = state.tracers[i];
      mesh.visible = t !== undefined;
      if (!t) return;
      const [fx, fz] = shiftCell(t.fromX, t.fromY);
      const [tx, tz] = shiftCell(t.toX, t.toY);
      mesh.position.set(fx, 1.3, fz);
      mesh.rotation.y = Math.atan2(-(tx - fx), -(tz - fz));
      mesh.scale.z = Math.hypot(tx - fx, tz - fz);
      mesh.material.opacity = 1 - t.age / 9;
    });
  }

  dispose(): void {
    disposeTree(this.scene);
    this.scene.clear();
    this.structures.clear();
    this.raiders.clear();
  }
}


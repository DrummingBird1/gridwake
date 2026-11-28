// The district in 3D, built from the shared layout: dark ground, roads with
// lane marks, instanced buildings with roof trims and window bands. "lights"
// (0..1) is how much of the grid is back: trims and windows light up in a
// fixed per-building order as the district is restored. About 8 draw calls.
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Material,
  type Object3D,
} from 'three';
import { hashSeed, Rng } from '../core/rng';
import { ROAD_WIDTH, type District } from '../content/district';

const DARK_TRIM = new Color(0x34507a);
const LIT_TRIMS = [new Color(0x35f2ff), new Color(0xff2d95), new Color(0xffb347)];
const DARK_WINDOW = new Color(0x182136);
const LIT_WINDOW = new Color(0xc08f55);

export interface CityView {
  readonly group: Group;
  setLights(level: number): void;
  dispose(): void;
}

/** Ground plane coordinates: sim (x, y) maps to world (x, 0, -y). */
export function toWorld(x: number, y: number): [number, number] {
  return [x, -y];
}

export function buildCity(district: District, lights: number): CityView {
  const group = new Group();
  const size = district.halfSize * 2 + 40;

  const ground = new Mesh(new PlaneGeometry(size, size), new MeshStandardMaterial({ color: 0x07090f, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  // Roads and lane marks merged into two meshes.
  const roadPositions: number[] = [];
  const markPositions: number[] = [];
  const curbPositions: number[] = [];
  const quad = (out: number[], x0: number, z0: number, x1: number, z1: number, y: number): void => {
    // Counter-clockwise seen from above, so the faces point up and are not culled.
    out.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0);
  };
  const half = district.halfSize;
  for (const line of district.roadLines) {
    quad(roadPositions, line - ROAD_WIDTH / 2, -half, line + ROAD_WIDTH / 2, half, 0.01);
    quad(roadPositions, -half, line - ROAD_WIDTH / 2, half, line + ROAD_WIDTH / 2, 0.012);
    // Curbs: a thin strip along both edges of every road, so streets read in the dark.
    for (const side of [-1, 1]) {
      const edge = line + side * (ROAD_WIDTH / 2 - 0.15);
      quad(curbPositions, edge - 0.15, -half, edge + 0.15, half, 0.025);
      quad(curbPositions, -half, edge - 0.15, half, edge + 0.15, 0.026);
    }
    for (let t = -half; t < half; t += 8) {
      quad(markPositions, line - 0.12, t, line + 0.12, t + 3.5, 0.02);
      quad(markPositions, t, line - 0.12, t + 3.5, line + 0.12, 0.021);
    }
  }
  const roadGeometry = new BufferGeometry();
  roadGeometry.setAttribute('position', new Float32BufferAttribute(roadPositions, 3));
  roadGeometry.computeVertexNormals();
  group.add(new Mesh(roadGeometry, new MeshStandardMaterial({ color: 0x11141f, roughness: 0.7, metalness: 0.2 })));
  const markGeometry = new BufferGeometry();
  markGeometry.setAttribute('position', new Float32BufferAttribute(markPositions, 3));
  const markMaterial = new MeshBasicMaterial({ color: 0x3a4766 });
  group.add(new Mesh(markGeometry, markMaterial));
  const curbGeometry = new BufferGeometry();
  curbGeometry.setAttribute('position', new Float32BufferAttribute(curbPositions, 3));
  const curbMaterial = new MeshBasicMaterial({ color: 0x1d4466 });
  group.add(new Mesh(curbGeometry, curbMaterial));

  // Plaza and yard surfaces.
  for (const area of [district.plaza, district.yard]) {
    const w = area.maxX - area.minX;
    const d = area.maxY - area.minY;
    const plate = new Mesh(new PlaneGeometry(w, d), new MeshStandardMaterial({ color: 0x0e1322, roughness: 0.8 }));
    plate.rotation.x = -Math.PI / 2;
    const [x, z] = toWorld((area.minX + area.maxX) / 2, (area.minY + area.maxY) / 2);
    plate.position.set(x, 0.03, z);
    group.add(plate);
  }

  // The district's outer barrier, which the collision world also has.
  const wallHeight = 5;
  const span = half * 2 + 8;
  const wallMaterial = new MeshStandardMaterial({ color: 0x2a3150, roughness: 0.9 });
  const wallTop = new MeshBasicMaterial({ color: 0xff2d95 });
  for (const [x, z, w, d] of [
    [0, -(half + 2), span, 4],
    [0, half + 2, span, 4],
    [half + 2, 0, 4, span],
    [-(half + 2), 0, 4, span],
  ] as const) {
    const wall = new Mesh(new BoxGeometry(w, wallHeight, d), wallMaterial);
    wall.position.set(x, wallHeight / 2, z);
    const top = new Mesh(new BoxGeometry(w + 0.1, 0.25, d + 0.1), wallTop);
    top.position.set(x, wallHeight, z);
    group.add(wall, top);
  }

  // Buildings, trims and window bands: one instanced mesh each.
  const unit = new BoxGeometry(1, 1, 1);
  unit.translate(0, 0.5, 0);
  const count = district.buildings.length;
  const bodies = new InstancedMesh(unit, new MeshStandardMaterial({ color: 0x4a5478, roughness: 0.75, metalness: 0.05 }), count);
  const trims = new InstancedMesh(unit, new MeshBasicMaterial({ color: 0xffffff }), count);
  const windowsPerBuilding = 3;
  const windows = new InstancedMesh(unit, new MeshBasicMaterial({ color: 0xffffff }), count * windowsPerBuilding);
  trims.instanceColor?.setUsage(DynamicDrawUsage);
  windows.instanceColor?.setUsage(DynamicDrawUsage);

  const m = new Matrix4();
  const rng = new Rng(hashSeed(`${district.id}:lights`));
  /** Order in which each building's lights return, 0..1. */
  const order: number[] = [];
  const trimHue: Color[] = [];
  district.buildings.forEach((b, i) => {
    const w = b.box.maxX - b.box.minX;
    const d = b.box.maxY - b.box.minY;
    const [x, z] = toWorld((b.box.minX + b.box.maxX) / 2, (b.box.minY + b.box.maxY) / 2);
    m.makeScale(w, b.height, d).setPosition(x, 0, z);
    bodies.setMatrixAt(i, m);
    m.makeScale(w + 0.3, 0.35, d + 0.3).setPosition(x, b.height, z);
    trims.setMatrixAt(i, m);
    for (let k = 0; k < windowsPerBuilding; k++) {
      const y = b.height * (0.25 + 0.22 * k);
      m.makeScale(w + 0.06, 0.5, d + 0.06).setPosition(x, y, z);
      windows.setMatrixAt(i * windowsPerBuilding + k, m);
    }
    order.push(rng.next());
    trimHue.push(rng.pick(LIT_TRIMS));
  });

  const setLights = (level: number): void => {
    const l = Math.min(1, Math.max(0, level));
    for (let i = 0; i < count; i++) {
      const on = (order[i] ?? 1) < l;
      trims.setColorAt(i, on ? (trimHue[i] as Color) : DARK_TRIM);
      for (let k = 0; k < windowsPerBuilding; k++) {
        const windowOn = on && ((i + k) % 3 !== 0 || l >= 1);
        windows.setColorAt(i * windowsPerBuilding + k, windowOn ? LIT_WINDOW : DARK_WINDOW);
      }
    }
    if (trims.instanceColor) trims.instanceColor.needsUpdate = true;
    if (windows.instanceColor) windows.instanceColor.needsUpdate = true;
    markMaterial.color.setHex(l > 0.5 ? 0x5a6c96 : 0x3a4766);
    curbMaterial.color.lerpColors(new Color(0x1d4466), new Color(0x2a9fbf), l);
  };
  setLights(lights);
  group.add(bodies, trims, windows);

  return {
    group,
    setLights,
    dispose: () => disposeTree(group),
  };
}

export function disposeTree(root: Object3D): void {
  root.traverse((node) => {
    const mesh = node as Partial<Mesh>;
    mesh.geometry?.dispose();
    const material = mesh.material as Material | Material[] | undefined;
    if (Array.isArray(material)) material.forEach((mat) => mat.dispose());
    else material?.dispose();
  });
}

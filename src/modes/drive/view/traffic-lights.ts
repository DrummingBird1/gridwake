// Traffic lights drawn with a handful of instanced meshes: one pole and three
// lamps per approach to each lit crossing. The lit lamp's position tells its
// meaning as well as its colour (red on top, amber in the middle, green at the
// bottom), so the signal reads without colour vision. The view only reads the
// signal from the sim's rules.
import { BoxGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3, type Scene } from 'three';
import type { District } from '../../../content/district';
import { buildRoadGraph, type RoadNode } from '../../../content/roads';
import { toWorld } from '../../../kit/city';
import { hasLights, signalAt, type Axis, type Signal } from '../sim/lights';

const CORNER = 6.6;
const HEIGHT: Readonly<Record<Signal, number>> = { red: 5.2, amber: 4.55, green: 3.9 };
const COLOR: Readonly<Record<Signal, number>> = { red: 0xff3344, amber: 0xffb347, green: 0x4dffb8 };

interface Pole {
  readonly node: RoadNode;
  readonly axis: Axis;
  readonly x: number;
  readonly z: number;
  /** Where the lamps sit: on the housing's face toward the approaching traffic. */
  readonly lampX: number;
  readonly lampZ: number;
}

export class TrafficLightsView {
  private readonly poles: Pole[] = [];
  private readonly lit: Record<Signal, InstancedMesh>;
  private readonly matrix = new Matrix4();
  private readonly q = new Quaternion();
  private readonly one = new Vector3(1, 1, 1);
  private readonly zero = new Vector3(0, 0, 0);
  private readonly p = new Vector3();
  private lastTick = -1;

  constructor(scene: Scene, district: District) {
    const graph = buildRoadGraph(district);
    for (const node of graph.nodes) {
      if (!hasLights(node)) continue;
      // One pole on the right-hand corner of each approach.
      // [corner offset x, y, axis, face direction x, y]: the face looks back at the oncoming cars.
      const approaches: ReadonlyArray<[number, number, Axis, number, number]> = [
        [CORNER, -CORNER, 'ns', 0, -1], // heading north
        [-CORNER, CORNER, 'ns', 0, 1], // heading south
        [-CORNER, -CORNER, 'ew', -1, 0], // heading east
        [CORNER, CORNER, 'ew', 1, 0], // heading west
      ];
      for (const [dx, dy, axis, fx, fy] of approaches) {
        const [x, z] = toWorld(node.x + dx, node.y + dy);
        const [lampX, lampZ] = toWorld(node.x + dx + fx * 0.42, node.y + dy + fy * 0.42);
        this.poles.push({ node, axis, x, z, lampX, lampZ });
      }
    }
    const count = Math.max(1, this.poles.length);
    const poleMesh = new InstancedMesh(new BoxGeometry(0.25, 5.6, 0.25), new MeshStandardMaterial({ color: 0x1a2030, roughness: 0.8 }), count);
    const housing = new InstancedMesh(new BoxGeometry(0.7, 2.1, 0.7), new MeshStandardMaterial({ color: 0x0c0f18, roughness: 0.6 }), count);
    this.poles.forEach((pole, i) => {
      this.matrix.makeTranslation(pole.x, 2.8, pole.z);
      poleMesh.setMatrixAt(i, this.matrix);
      this.matrix.makeTranslation(pole.x, HEIGHT.amber, pole.z);
      housing.setMatrixAt(i, this.matrix);
    });
    poleMesh.count = this.poles.length;
    housing.count = this.poles.length;
    const lamp = new SphereGeometry(0.26, 8, 6);
    this.lit = {
      red: new InstancedMesh(lamp, new MeshBasicMaterial({ color: COLOR.red }), count),
      amber: new InstancedMesh(lamp.clone(), new MeshBasicMaterial({ color: COLOR.amber }), count),
      green: new InstancedMesh(lamp.clone(), new MeshBasicMaterial({ color: COLOR.green }), count),
    };
    scene.add(poleMesh, housing, this.lit.red, this.lit.amber, this.lit.green);
  }

  get poleCount(): number {
    return this.poles.length;
  }

  update(tick: number): void {
    // Lights change a few times a second at most; skip frames on the same tick.
    if (tick === this.lastTick) return;
    this.lastTick = tick;
    this.poles.forEach((pole, i) => {
      const signal = signalAt(pole.node, pole.axis, tick);
      for (const s of ['red', 'amber', 'green'] as const) {
        this.p.set(pole.lampX, HEIGHT[s], pole.lampZ);
        this.matrix.compose(this.p, this.q, s === signal ? this.one : this.zero);
        this.lit[s].setMatrixAt(i, this.matrix);
      }
    });
    for (const s of ['red', 'amber', 'green'] as const) {
      this.lit[s].count = this.poles.length;
      this.lit[s].instanceMatrix.needsUpdate = true;
    }
  }
}

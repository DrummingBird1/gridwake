// Grid power: nodes within link range form connected networks; a broken
// node (destroyed, or a cut pylon) neither produces nor conducts. Each
// network balances its own supply and demand every tick: surplus charges its
// batteries, a shortfall is covered from batteries, and if that is not
// enough, consumers are powered in priority order (the core first) and the
// rest go dark. An unpowered consumer draws nothing. Pure.

export interface PowerNode {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** False when broken: it neither conducts nor works. */
  readonly online: boolean;
  /** Energy produced per second right now. */
  readonly output: number;
  /** Energy wanted per second right now (0 for pure conductors and sources). */
  readonly demand: number;
  /** Lower goes first in a shortage. */
  readonly priority: number;
  readonly battery?: { readonly charge: number; readonly capacity: number; readonly rate: number };
}

export interface PowerResult {
  readonly powered: ReadonlySet<number>;
  /** Pairs of node ids with a live link, for drawing. */
  readonly links: ReadonlyArray<readonly [number, number]>;
  /** New charge per battery node id. */
  readonly charge: ReadonlyMap<number, number>;
  /** Network id per node id (only online nodes). */
  readonly network: ReadonlyMap<number, number>;
  readonly supply: number;
  readonly demand: number;
  /** Demand that went unpowered this tick. */
  readonly unmet: number;
}

export function solvePower(nodes: readonly PowerNode[], linkRange: number, dt: number): PowerResult {
  const online = nodes.filter((n) => n.online);
  const links: Array<readonly [number, number]> = [];
  const adjacency = new Map<number, number[]>(online.map((n) => [n.id, []]));
  for (let i = 0; i < online.length; i++) {
    for (let j = i + 1; j < online.length; j++) {
      const a = online[i] as PowerNode;
      const b = online[j] as PowerNode;
      if (Math.hypot(a.x - b.x, a.y - b.y) <= linkRange) {
        links.push([a.id, b.id]);
        adjacency.get(a.id)?.push(b.id);
        adjacency.get(b.id)?.push(a.id);
      }
    }
  }

  const byId = new Map(online.map((n) => [n.id, n]));
  const network = new Map<number, number>();
  const powered = new Set<number>();
  const charge = new Map<number, number>();
  for (const n of nodes) if (n.battery) charge.set(n.id, n.battery.charge);
  let totalSupply = 0;
  let totalDemand = 0;
  let unmet = 0;
  let networkId = 0;

  for (const start of online) {
    if (network.has(start.id)) continue;
    const members: PowerNode[] = [];
    const queue = [start.id];
    network.set(start.id, networkId);
    while (queue.length > 0) {
      const id = queue.shift() as number;
      members.push(byId.get(id) as PowerNode);
      for (const next of adjacency.get(id) ?? []) {
        if (network.has(next)) continue;
        network.set(next, networkId);
        queue.push(next);
      }
    }
    networkId++;

    const supply = members.reduce((sum, n) => sum + Math.max(0, n.output), 0);
    const consumers = members.filter((n) => n.demand > 0).sort((a, b) => a.priority - b.priority || a.id - b.id);
    const demand = consumers.reduce((sum, n) => sum + n.demand, 0);
    const batteries = members.filter((n) => n.battery);
    totalSupply += supply;
    totalDemand += demand;

    // What the batteries can give this tick, at most their rate.
    const canGive = batteries.reduce((sum, n) => sum + Math.min(n.battery!.rate, n.battery!.charge / dt), 0);
    let available = supply + canGive;
    let used = 0;
    for (const c of consumers) {
      if (available + 1e-9 >= c.demand) {
        powered.add(c.id);
        available -= c.demand;
        used += c.demand;
      } else unmet += c.demand;
    }
    // Sources and conductors count as powered when the network carries any supply.
    for (const n of members) if (n.demand === 0 && (supply > 0 || canGive > 0)) powered.add(n.id);

    // Batteries cover what supply could not, or take the surplus, each at most its rate this tick.
    const balance = supply - used;
    if (batteries.length > 0 && Math.abs(balance) > 1e-12) {
      const moved = new Map<number, number>();
      let left = Math.abs(balance) * dt;
      for (let pass = 0; pass < batteries.length && left > 1e-12; pass++) {
        const share = left / batteries.length;
        for (const b of batteries) {
          const have = charge.get(b.id) ?? 0;
          const budget = b.battery!.rate * dt - (moved.get(b.id) ?? 0);
          const room = balance < 0 ? have : b.battery!.capacity - have;
          const amount = Math.max(0, Math.min(share, budget, room, left));
          if (amount <= 0) continue;
          charge.set(b.id, balance < 0 ? have - amount : have + amount);
          moved.set(b.id, (moved.get(b.id) ?? 0) + amount);
          left -= amount;
        }
      }
    }
  }
  return { powered, links, charge, network, supply: totalSupply, demand: totalDemand, unmet };
}

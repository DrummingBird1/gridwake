// District map for the hub, drawn as SVG from the same layout as the 3D
// city. Blocks light up in the same fixed order as the city's windows as
// missions are completed; mission sites are numbered and show their state.
// The map is a picture of a place, so it is never mirrored for right-to-left.
import { hashSeed, Rng } from '../core/rng';
import type { District } from '../content/district';
import { missionMode, type MissionId } from '../game/campaign';

const SVG_NS = 'http://www.w3.org/2000/svg';

export type SiteState = 'locked' | 'open' | 'next' | 'done';

export interface MapSite {
  readonly mission: MissionId;
  readonly number: number;
  readonly state: SiteState;
  readonly label: string;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Where each mission happens on the map, in district coordinates. */
export function siteOf(district: District, mission: MissionId): { x: number; y: number } {
  const centre = (b: { minX: number; maxX: number; minY: number; maxY: number }): { x: number; y: number } => ({
    x: (b.minX + b.maxX) / 2,
    y: (b.minY + b.maxY) / 2,
  });
  switch (missionMode(mission)) {
    case 'drive':
      return district.depot;
    case 'combat':
      return centre(district.plaza);
    case 'hack':
      // The junction on the road beside the yard, clear of the yard's own marker.
      return { x: district.yard.minX - 6, y: district.yard.maxY + 6 };
    case 'defense':
      return centre(district.yard);
  }
}

export function buildHubMap(district: District, lights: number, sites: readonly MapSite[], label: string): SVGSVGElement {
  const h = district.halfSize + 8;
  const svg = el('svg', { viewBox: `${-h} ${-h} ${h * 2} ${h * 2}`, class: 'hub-map', role: 'img', 'aria-label': label });
  svg.setAttribute('dir', 'ltr');
  svg.append(el('rect', { x: -h, y: -h, width: h * 2, height: h * 2, class: 'hub-map__bg', rx: 6 }));

  const rng = new Rng(hashSeed(`${district.id}:lights`));
  for (const b of district.buildings) {
    const lit = rng.next() < lights;
    svg.append(
      el('rect', {
        x: b.box.minX,
        y: -b.box.maxY,
        width: b.box.maxX - b.box.minX,
        height: b.box.maxY - b.box.minY,
        class: lit ? 'hub-map__block is-lit' : 'hub-map__block',
      }),
    );
  }

  const done = (mission: MissionId): boolean => sites.find((s) => s.mission === mission)?.state === 'done';
  const route = [district.depot, ...district.driveRoute].map((p) => `${p.x},${-p.y}`).join(' ');
  svg.append(el('polyline', { points: route, class: done('d1-arrive') ? 'hub-map__route is-done' : 'hub-map__route' }));

  for (const site of sites) {
    const p = siteOf(district, site.mission);
    const group = el('g', { class: `hub-map__site is-${site.state}`, transform: `translate(${p.x} ${-p.y})` });
    const title = el('title', {});
    title.textContent = site.label;
    group.append(title, el('circle', { r: 9 }));
    const text = el('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    text.textContent = String(site.number);
    group.append(text);
    svg.append(group);
  }
  return svg;
}

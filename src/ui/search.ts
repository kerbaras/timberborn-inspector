import type { MapEntity } from '../parser';

const leafCache = new WeakMap<MapEntity, [string, string][]>();

/** Every leaf of an entity's components as [lower-case dotted path, value text]. */
export function leaves(e: MapEntity): [string, string][] {
  let out = leafCache.get(e);
  if (out) return out;
  out = [];
  const walk = (v: unknown, path: string) => {
    if (v && typeof v === 'object') {
      for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k.toLowerCase()}` : k.toLowerCase());
    } else {
      out!.push([path, String(v).toLowerCase()]);
    }
  };
  walk(e.components, '');
  leafCache.set(e, out);
  return out;
}

/** Whether the entity's footprint covers column (x, y), and layer z when given. */
export function covers(e: MapEntity, x: number, y: number, z?: number): boolean {
  const p = e.position;
  if (!p) return false;
  const rotated = e.orientation === 90 || e.orientation === 270;
  const fx = rotated ? e.footprint.y : e.footprint.x;
  const fy = rotated ? e.footprint.x : e.footprint.y;
  const inXY = x >= p.x && x < p.x + fx && y >= p.y && y < p.y + fy;
  return inXY && (z === undefined || (z >= p.z && z < p.z + e.footprint.z));
}

const COORDS = /^(-?\d+)\s*[,\s]\s*(-?\d+)(?:\s*[,\s]\s*(-?\d+))?$/;
const FIELD = /^([\w.]+)\s*[:=]\s*(.+)$/;

function valueMatches(actual: string, wanted: string) {
  const a = Number(actual);
  const w = Number(wanted);
  if (actual !== '' && wanted !== '' && !Number.isNaN(a) && !Number.isNaN(w)) return a === w;
  return actual.includes(wanted);
}

/**
 * Builds a predicate from the search box text:
 * `x,y` or `x y z` matches what occupies that tile, `field:value` matches a component field,
 * anything else matches template, id or component field names.
 */
export function entityMatcher(query: string): (e: MapEntity) => boolean {
  const q = query.trim().toLowerCase();
  if (!q) return () => true;
  const coords = COORDS.exec(q);
  if (coords) {
    const [x, y, z] = coords.slice(1).map((v) => (v === undefined ? undefined : Number(v)));
    return (e) => covers(e, x!, y!, z);
  }
  const plain = (e: MapEntity) =>
    e.template.toLowerCase().includes(q) ||
    e.id.toLowerCase().includes(q) ||
    Object.keys(e.components).some((k) => k.toLowerCase().includes(q)) ||
    leaves(e).some(([path]) => path.includes(q));
  const field = FIELD.exec(q);
  if (field) {
    const [, key, wanted] = field;
    return (e) => leaves(e).some(([path, v]) => path.includes(key) && valueMatches(v, wanted.trim())) || plain(e);
  }
  return plain;
}

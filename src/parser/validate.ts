import type { Issue, MapEntity } from './types';
import { isFootprintKnown } from './entities';

interface ValidateInput {
  kind: 'map' | 'save';
  gameVersion: string;
  versionTxt: string | null;
  metadata: Record<string, unknown>;
  width: number;
  depth: number;
  layers: number;
  voxels: Uint8Array;
  surface: Int16Array;
  entities: MapEntity[];
}

/** Grounded-object checks only make sense for things that sit on terrain. */
const GROUNDED = new Set(['tree', 'bush', 'ruin', 'start', 'storage', 'water']);
/** Placed in or under the terrain on purpose. */
const UNDERGROUND = /Aquifer|Underground/i;
/** Player buildings, the only objects that sit on other buildings. */
const BUILT = new Set(['building', 'storage']);

export function validate(m: ValidateInput): Issue[] {
  const issues: Issue[] = [];
  if (m.versionTxt && m.gameVersion && m.versionTxt !== m.gameVersion) {
    issues.push({
      severity: 'warning',
      message: `version.txt (${m.versionTxt}) does not match world.json GameVersion (${m.gameVersion}).`,
      why: 'Usually harmless; it often means the file was edited by hand or by another tool.',
    });
  }
  const mw = m.metadata.Width;
  const mh = m.metadata.Height;
  if (typeof mw === 'number' && typeof mh === 'number' && (mw !== m.width || mh !== m.depth)) {
    issues.push({
      severity: 'error',
      message: `map_metadata.json says ${mw}×${mh} but MapSize is ${m.width}×${m.depth}.`,
      why: 'Map lists read the metadata size, so they will show the wrong size.',
    });
  }

  const starts = m.entities.filter((e) => e.category === 'start');
  if (starts.length === 0 && m.kind === 'map') issues.push({ severity: 'warning', message: 'No starting location.', why: 'A playable map needs exactly one starting location.' });
  if (starts.length > 1) issues.push({ severity: 'warning', message: `${starts.length} starting locations.`, why: 'A playable map needs exactly one starting location.' });

  const ids = new Map<string, number>();
  for (const e of m.entities) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) {
    if (n > 1) issues.push({ severity: 'error', message: `Entity id ${id} is used ${n} times.`, why: 'Ids must be unique; the game may drop or mix up the copies on load.', entityId: id });
  }

  const area = m.width * m.depth;
  const solid = (x: number, y: number, z: number) =>
    z >= 0 && z < m.layers && m.voxels[z * area + y * m.width + x] === 1;
  // Overhangs, slopes, dams and other block objects can hold things up too.
  const occupied = new Set<number>();
  const footprintSupported = (x: number, y: number, z: number, fx: number, fy: number) => {
    for (let dy = 0; dy < fy; dy++) for (let dx = 0; dx < fx; dx++) if (supported(x + dx, y + dy, z)) return true;
    return false;
  };

  for (const e of m.entities) {
    const p = e.position;
    if (!p) continue;
    const rotated = e.orientation === 90 || e.orientation === 270;
    const fx = rotated ? e.footprint.y : e.footprint.x;
    const fy = rotated ? e.footprint.x : e.footprint.y;
    for (let dx = 0; dx < fx; dx++)
      for (let dy = 0; dy < fy; dy++)
        for (let dz = 0; dz < e.footprint.z; dz++) occupied.add(((p.z + dz) * m.depth + p.y + dy) * m.width + p.x + dx);
  }
  const supported = (x: number, y: number, z: number) =>
    z <= 0 || solid(x, y, z - 1) || occupied.has(((z - 1) * m.depth + y) * m.width + x);
  // Lowest building of unknown size anchored in each column: it may be taller and wider than assumed.
  const lowestAnchor = new Map<number, number>();
  for (const e of m.entities) {
    const p = e.position;
    if (!p || !BUILT.has(e.category) || isFootprintKnown(e.template, e.components)) continue;
    const k = p.y * m.width + p.x;
    if (!(lowestAnchor.get(k)! <= p.z)) lowestAnchor.set(k, p.z);
  }
  const UNKNOWN_REACH = 2;
  /** Without a saved size the footprint could extend a few blocks in any direction, onto a neighbor of unknown height. */
  const maybeSupported = (x: number, y: number, z: number) => {
    for (let dy = -UNKNOWN_REACH; dy <= UNKNOWN_REACH; dy++)
      for (let dx = -UNKNOWN_REACH; dx <= UNKNOWN_REACH; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= m.width || ny >= m.depth) continue;
        if (supported(nx, ny, z) || lowestAnchor.get(ny * m.width + nx)! < z) return true;
      }
    return false;
  };

  for (const e of m.entities) {
    const p = e.position;
    if (!p) continue;
    const rotated = e.orientation === 90 || e.orientation === 270;
    const fx = rotated ? e.footprint.y : e.footprint.x;
    const fy = rotated ? e.footprint.x : e.footprint.y;
    if (p.x < 0 || p.y < 0 || p.x + fx > m.width || p.y + fy > m.depth || p.z < 0 || p.z >= m.layers) {
      issues.push({
        severity: 'error',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z})${fx > 1 || fy > 1 ? ` with a ${fx}×${fy} footprint` : ''} is outside the map.`,
        why: 'Objects outside the map can fail to load and cannot be reached.',
        entityId: e.id,
      });
      continue;
    }
    if (e.category === 'water') {
      const strength = (e.components.WaterSource as Record<string, unknown> | undefined)?.SpecifiedStrength;
      if (strength === 0) {
        issues.push({
          severity: 'warning',
          message: `Water source at (${p.x}, ${p.y}, ${p.z}) has specified strength 0.`,
          why: 'It adds no water, so rivers it should feed stay dry.',
          entityId: e.id,
        });
      }
    }
    if (!GROUNDED.has(e.category) || UNDERGROUND.test(e.template)) continue;
    if (solid(p.x, p.y, p.z)) {
      issues.push({
        severity: 'warning',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z}) is inside solid terrain.`,
        why: 'It is hidden in the ground, usually because the terrain was raised after placing it.',
        entityId: e.id,
      });
    } else if (!footprintSupported(p.x, p.y, p.z, fx, fy) && (!BUILT.has(e.category) || isFootprintKnown(e.template, e.components) || !maybeSupported(p.x, p.y, p.z))) {
      issues.push({
        severity: 'warning',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z}) is floating: no terrain below it (ground height there is ${m.surface[p.y * m.width + p.x]}).`,
        why: 'Nothing holds it up, usually because the terrain was lowered after placing it.',
        entityId: e.id,
      });
    }
  }
  return issues;
}

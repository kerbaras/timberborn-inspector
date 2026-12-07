import type { Issue, MapEntity } from './types';

interface ValidateInput {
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

export function validate(m: ValidateInput): Issue[] {
  const issues: Issue[] = [];
  if (m.versionTxt && m.gameVersion && m.versionTxt !== m.gameVersion) {
    issues.push({
      severity: 'warning',
      message: `version.txt (${m.versionTxt}) does not match world.json GameVersion (${m.gameVersion}).`,
    });
  }
  const mw = m.metadata.Width;
  const mh = m.metadata.Height;
  if (typeof mw === 'number' && typeof mh === 'number' && (mw !== m.width || mh !== m.depth)) {
    issues.push({
      severity: 'error',
      message: `map_metadata.json says ${mw}×${mh} but MapSize is ${m.width}×${m.depth}.`,
    });
  }

  const starts = m.entities.filter((e) => e.category === 'start');
  if (starts.length === 0) issues.push({ severity: 'warning', message: 'No StartingLocation entity.' });
  if (starts.length > 1) issues.push({ severity: 'warning', message: `${starts.length} StartingLocation entities.` });

  const ids = new Map<string, number>();
  for (const e of m.entities) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) {
    if (n > 1) issues.push({ severity: 'error', message: `Entity id ${id} is used ${n} times.`, entityId: id });
  }

  const area = m.width * m.depth;
  const solid = (x: number, y: number, z: number) =>
    z >= 0 && z < m.layers && m.voxels[z * area + y * m.width + x] === 1;

  for (const e of m.entities) {
    const p = e.position;
    if (!p) continue;
    const rotated = e.orientation === 90 || e.orientation === 270;
    const fx = rotated ? e.footprint.y : e.footprint.x;
    const fy = rotated ? e.footprint.x : e.footprint.y;
    if (p.x < 0 || p.y < 0 || p.x + fx > m.width || p.y + fy > m.depth || p.z < 0 || p.z >= m.layers) {
      issues.push({
        severity: 'error',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z}) ${fx > 1 || fy > 1 ? ` with a ${fx}×${fy} footprint` : ''} is outside the map.`,
        entityId: e.id,
      });
      continue;
    }
    if (e.category === 'water') {
      const strength = (e.components.WaterSource as Record<string, unknown> | undefined)?.SpecifiedStrength;
      if (strength === 0) {
        issues.push({ severity: 'info', message: `Water source at (${p.x}, ${p.y}) has strength 0.`, entityId: e.id });
      }
    }
    if (!GROUNDED.has(e.category)) continue;
    if (solid(p.x, p.y, p.z)) {
      issues.push({
        severity: 'warning',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z}) is inside solid terrain.`,
        entityId: e.id,
      });
    } else if (!solid(p.x, p.y, p.z - 1)) {
      issues.push({
        severity: 'warning',
        message: `${e.template} at (${p.x}, ${p.y}, ${p.z}) is floating: no terrain below it (top is ${m.surface[p.y * m.width + p.x]}).`,
        entityId: e.id,
      });
    }
  }
  return issues;
}

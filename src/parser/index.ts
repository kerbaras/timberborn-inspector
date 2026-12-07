import { readArchive } from './archive';
import { readClock } from './clock';
import { readEntities } from './entities';
import { readOverlays } from './overlays';
import { readTerrain } from './terrain';
import type { TimberMap } from './types';
import { validate } from './validate';

export type * from './types';
export { formatGameDays, formatRelative } from './clock';

const SAVE_SINGLETONS = /DayNight|District|Population|GameCycle|Faction|Science/i;

/** Replaces long `{ Array: "..." }` strings so singletons can be shown as JSON. */
function summarise(value: unknown): unknown {
  if (typeof value === 'string' && value.length > 200) {
    const tokens = value.length > 2_000_000 ? '≈' + Math.round(value.length / 2) : String(value.split(' ').length);
    return `‹${tokens} values›`;
  }
  if (Array.isArray(value)) return value.map(summarise);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, summarise(v)]));
  }
  return value;
}

export function parseWorld(
  world: Record<string, unknown>,
  extra: { fileName?: string; metadata?: Record<string, unknown>; versionTxt?: string | null; thumbnail?: Uint8Array | null } = {},
): TimberMap {
  const singletons = (world.Singletons ?? {}) as Record<string, unknown>;
  const metadata = extra.metadata ?? {};
  const size = (singletons.MapSize as { Size?: { X?: number; Y?: number } } | undefined)?.Size;
  const width = Number(size?.X ?? metadata.Width ?? 0);
  const depth = Number(size?.Y ?? metadata.Height ?? 0);
  if (!width || !depth) throw new Error('Could not find the map size (Singletons.MapSize or map_metadata.json).');

  const terrain = readTerrain(singletons, width, depth);
  const entities = readEntities(world.Entities);
  const gameVersion = String(world.GameVersion ?? '');
  const versionTxt = extra.versionTxt ?? null;
  const clock = readClock(singletons);
  const isSave = clock !== null || Object.keys(singletons).some((k) => SAVE_SINGLETONS.test(k));
  const issues = [
    ...terrain.issues,
    ...validate({ kind: isSave ? 'save' : 'map', gameVersion, versionTxt, metadata, width, depth, ...terrain, entities }),
  ];

  return {
    fileName: extra.fileName ?? 'world.json',
    gameVersion,
    versionTxt,
    timestamp: typeof world.Timestamp === 'string' ? world.Timestamp : null,
    metadata,
    adapter: terrain.adapter,
    kind: isSave ? 'save' : 'map',
    width,
    depth,
    layers: terrain.layers,
    voxels: terrain.voxels,
    surface: terrain.surface,
    overlays: readOverlays(singletons, width, depth),
    entities,
    singletons: summarise(singletons) as Record<string, unknown>,
    clock,
    thumbnail: extra.thumbnail ?? null,
    issues,
  };
}

/** Parses the bytes of a `.timber` file (or a bare world.json). */
export function parseTimber(bytes: Uint8Array, fileName = 'map.timber'): TimberMap {
  const archive = readArchive(bytes);
  return parseWorld(archive.world, { fileName, ...archive });
}

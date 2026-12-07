import { arrayText, parseBitArray, parseNumberArray } from './arrays';
import type { Issue } from './types';

/** Vertical slots per column since Update 7 (`MaxGameTerrainHeight` 22, plus one). */
export const DEFAULT_LAYERS = 23;

export interface Terrain {
  adapter: string;
  layers: number;
  voxels: Uint8Array;
  surface: Int16Array;
  issues: Issue[];
}

interface TerrainAdapter {
  name: string;
  matches(terrainMap: Record<string, unknown>): boolean;
  read(terrainMap: Record<string, unknown>, width: number, depth: number): Terrain;
}

/** Update 7 and later: a 3D voxel grid, Z outermost, then Y, then X. */
const voxelAdapter: TerrainAdapter = {
  name: 'voxels (Update 7+)',
  matches: (t) => arrayText(t.Voxels) !== null,
  read(t, width, depth) {
    const issues: Issue[] = [];
    const voxels = parseBitArray(arrayText(t.Voxels)!);
    const area = width * depth;
    let layers = DEFAULT_LAYERS;
    if (voxels.length !== area * DEFAULT_LAYERS) {
      if (area > 0 && voxels.length % area === 0) {
        layers = voxels.length / area;
        issues.push({
          severity: 'warning',
          message: `Terrain has ${layers} voxel layers per column; the game expects ${DEFAULT_LAYERS} and may fail to load it.`,
        });
      } else {
        issues.push({
          severity: 'error',
          message: `Terrain has ${voxels.length} voxels, which is not a multiple of the ${width}×${depth} map area.`,
        });
        layers = Math.max(1, Math.floor(voxels.length / Math.max(area, 1)));
      }
    }
    const surface = new Int16Array(area);
    let gapColumns = 0;
    for (let i = 0; i < area; i++) {
      let top = 0;
      let sawAir = false;
      let gap = false;
      for (let z = 0; z < layers; z++) {
        if (voxels[z * area + i]) {
          top = z + 1;
          if (sawAir) gap = true;
        } else sawAir = true;
      }
      surface[i] = top;
      if (gap) gapColumns++;
    }
    if (gapColumns > 0) {
      issues.push({
        severity: 'info',
        message: `${gapColumns} columns have air below solid terrain (overhangs or caves).`,
      });
    }
    return { adapter: this.name, layers, voxels, surface, issues };
  },
};

/** Before Update 7: one height per column, no overhangs. */
const heightmapAdapter: TerrainAdapter = {
  name: 'heightmap (pre-Update 7)',
  matches: (t) => arrayText(t.Heights) !== null,
  read(t, width, depth) {
    const issues: Issue[] = [];
    const heights = parseNumberArray(arrayText(t.Heights)!);
    const area = width * depth;
    if (heights.length !== area) {
      issues.push({
        severity: 'error',
        message: `Heightmap has ${heights.length} values for a ${width}×${depth} map.`,
      });
    }
    let max = 0;
    for (let i = 0; i < area; i++) max = Math.max(max, heights[i] ?? 0);
    const layers = Math.max(DEFAULT_LAYERS, Math.ceil(max) + 1);
    const voxels = new Uint8Array(area * layers);
    const surface = new Int16Array(area);
    for (let i = 0; i < area; i++) {
      const h = Math.max(0, Math.min(layers, Math.round(heights[i] ?? 0)));
      surface[i] = h;
      for (let z = 0; z < h; z++) voxels[z * area + i] = 1;
    }
    return { adapter: this.name, layers, voxels, surface, issues };
  },
};

const ADAPTERS = [voxelAdapter, heightmapAdapter];

export function readTerrain(singletons: Record<string, unknown>, width: number, depth: number): Terrain {
  const terrainMap = singletons.TerrainMap as Record<string, unknown> | undefined;
  if (terrainMap) {
    const adapter = ADAPTERS.find((a) => a.matches(terrainMap));
    if (adapter) return adapter.read(terrainMap, width, depth);
  }
  const area = width * depth;
  return {
    adapter: 'none',
    layers: DEFAULT_LAYERS,
    voxels: new Uint8Array(area * DEFAULT_LAYERS),
    surface: new Int16Array(area),
    issues: [{ severity: 'error', message: 'No terrain found: TerrainMap has neither Voxels nor Heights.' }],
  };
}

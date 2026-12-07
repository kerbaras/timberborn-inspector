import { readFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { formatGameDays, parseTimber } from '../src/parser';
import { categorize, findTimeFields } from '../src/parser/entities';

const sample = new Uint8Array(readFileSync(new URL('../public/samples/practice-valley.timber', import.meta.url)));

function timber(world: object, metadata: object = {}, version?: string) {
  const files: Record<string, Uint8Array> = {
    'world.json': strToU8(JSON.stringify(world)),
    'map_metadata.json': strToU8(JSON.stringify(metadata)),
  };
  if (version) files['version.txt'] = strToU8(version);
  return zipSync(files);
}

function flatVoxels(w: number, h: number, ground: number, layers = 23) {
  const bits: number[] = [];
  for (let z = 0; z < layers; z++) for (let i = 0; i < w * h; i++) bits.push(z < ground ? 1 : 0);
  return bits.join(' ');
}

describe('Practice Valley (game 1.0.13.1)', () => {
  const map = parseTimber(sample, 'Practice Valley.timber');

  it('reads size, version and voxel terrain', () => {
    expect(map.width).toBe(128);
    expect(map.depth).toBe(128);
    expect(map.layers).toBe(23);
    expect(map.gameVersion).toBe('1.0.13.1-b769e88-sm');
    expect(map.versionTxt).toBe(map.gameVersion);
    expect(map.adapter).toMatch(/voxels/);
    expect(map.kind).toBe('map');
    expect(map.voxels.length).toBe(128 * 128 * 23);
  });

  it('reads all entities with positions', () => {
    expect(map.entities).toHaveLength(1644);
    expect(map.entities.filter((e) => e.category === 'water')).toHaveLength(20);
    expect(map.entities.filter((e) => e.category === 'start')).toHaveLength(1);
    expect(map.entities.every((e) => e.position !== null)).toBe(true);
  });

  it('exposes water source properties', () => {
    const src = map.entities.find((e) => e.id === 'b77a1aa5-31a7-4dad-abfc-2c8abdd232e6')!;
    expect(src.template).toBe('WaterSource');
    expect(src.components.WaterSource).toEqual({ SpecifiedStrength: 0.4, CurrentStrength: 0 });
    expect(src.position).toEqual({ x: 40, y: 123, z: 10 });
  });

  it('places entities on the first air voxel of their column', () => {
    const start = map.entities.find((e) => e.category === 'start')!;
    const p = start.position!;
    expect(map.surface[p.y * map.width + p.x]).toBe(p.z);
    expect(start.orientation).toBe(180);
    expect(map.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('reads stacked-level overlays', () => {
    expect(map.overlays.water?.levels).toBe(2);
    expect(map.overlays.moisture?.values.length).toBe(128 * 128);
  });

  it('knows ruin heights from the template name', () => {
    const ruin = map.entities.find((e) => e.template === 'RuinColumnH5')!;
    expect(ruin.footprint.z).toBe(5);
  });
});

describe('version adapters', () => {
  it('reads a 0.7-era voxel map', () => {
    const map = parseTimber(
      timber(
        {
          GameVersion: '0.7.10.13-a445513-gw',
          Singletons: { MapSize: { Size: { X: 4, Y: 4 } }, TerrainMap: { Voxels: { Array: flatVoxels(4, 4, 3) } } },
          Entities: [{ Id: 'a', Template: 'StartingLocation', Components: { BlockObject: { Coordinates: { X: 1, Y: 1, Z: 3 }, Orientation: 'Cw0' } } }],
        },
        { Width: 4, Height: 4 },
        '0.7.10.13-a445513-gw',
      ),
    );
    expect(map.surface.every((h) => h === 3)).toBe(true);
    expect(map.issues).toEqual([]);
  });

  it('reads a pre-Update 7 heightmap', () => {
    const heights = Array.from({ length: 9 }, (_, i) => (i === 4 ? 6 : 2)).join(' ');
    const map = parseTimber(
      timber({ GameVersion: '0.4.0', Singletons: { MapSize: { Size: { X: 3, Y: 3 } }, TerrainMap: { Heights: { Array: heights } } }, Entities: [] }),
    );
    expect(map.adapter).toMatch(/heightmap/);
    expect(map.surface[4]).toBe(6);
    expect(map.voxels[5 * 9 + 4]).toBe(1);
    expect(map.voxels[2 * 9 + 0]).toBe(0);
  });

  it('accepts a bare world.json', () => {
    const world = { GameVersion: '1.1', Singletons: { MapSize: { Size: { X: 2, Y: 2 } }, TerrainMap: { Voxels: { Array: flatVoxels(2, 2, 1) } } }, Entities: [] };
    const map = parseTimber(strToU8(JSON.stringify(world)), 'world.json');
    expect(map.width).toBe(2);
  });

  it('flags a wrong layer count and floating entities', () => {
    const map = parseTimber(
      timber({
        Singletons: { MapSize: { Size: { X: 2, Y: 2 } }, TerrainMap: { Voxels: { Array: flatVoxels(2, 2, 1, 16) } } },
        Entities: [
          { Id: 'x', Template: 'Pine', Components: { BlockObject: { Coordinates: { X: 0, Y: 0, Z: 5 } } } },
          { Id: 'x', Template: 'StartingLocation', Components: { BlockObject: { Coordinates: { X: 1, Y: 1, Z: 1 } } } },
        ],
      }),
    );
    expect(map.layers).toBe(16);
    const text = map.issues.map((i) => i.message).join('\n');
    expect(text).toMatch(/16 voxel layers/);
    expect(text).toMatch(/floating/);
    expect(text).toMatch(/used 2 times/);
  });
});

describe('validation', () => {
  it('flags a footprint that runs off the map edge', () => {
    const map = parseTimber(
      timber({
        Singletons: { MapSize: { Size: { X: 4, Y: 4 } }, TerrainMap: { Voxels: { Array: flatVoxels(4, 4, 1) } } },
        Entities: [
          { Id: 's', Template: 'StartingLocation', Components: { BlockObject: { Coordinates: { X: 0, Y: 0, Z: 1 } } } },
          { Id: 'w', Template: 'ReserveWarehouse', Components: { BlockObject: { Coordinates: { X: 3, Y: 0, Z: 1 } } } },
        ],
      }),
    );
    expect(map.issues.map((i) => i.message).join('\n')).toMatch(/ReserveWarehouse.*outside the map/);
  });
});

describe('saves', () => {
  it('finds detonation times and the game clock', () => {
    const map = parseTimber(
      timber({
        Singletons: {
          MapSize: { Size: { X: 2, Y: 2 } },
          TerrainMap: { Voxels: { Array: flatVoxels(2, 2, 1) } },
          DayNightCycle: { DayNumber: 12, HoursPassedToday: 6 },
        },
        Entities: [
          {
            Id: 'd',
            Template: 'Dynamite.Folktails',
            Components: { BlockObject: { Coordinates: { X: 0, Y: 0, Z: 1 } }, Dynamite: { DetonationTime: 12.5, Depth: 1 } },
          },
        ],
      }),
    );
    expect(map.kind).toBe('save');
    expect(map.clock?.days).toBe(12.25);
    const dyn = map.entities[0];
    expect(dyn.category).toBe('explosive');
    expect(dyn.timeFields).toEqual([{ path: 'Dynamite.DetonationTime', value: 12.5, kind: 'timestamp' }]);
    expect(formatGameDays(12.5)).toBe('day 12, 12:00');
  });
});

describe('1.1 maps and older formats', () => {
  const world = (entities: object[]) => ({
    Singletons: { MapSize: { Size: { X: 4, Y: 4 } }, TerrainMap: { Voxels: { Array: flatVoxels(4, 4, 1) } } },
    Entities: [{ Id: 's', Template: 'StartingLocation', Components: { BlockObject: { Coordinates: { X: 0, Y: 0, Z: 1 } } } }, ...entities],
  });

  it('opens a .timber wrapped in a download zip', () => {
    const inner = timber(world([]));
    const outer = zipSync({ 'My Map.timber': inner });
    expect(parseTimber(outer).width).toBe(4);
  });

  it('reads pre-Update-7 orientation objects, crops and timer kinds', () => {
    const map = parseTimber(
      timber(
        world([
          { Id: 'a', Template: 'Slope', Components: { BlockObject: { Coordinates: { X: 1, Y: 1, Z: 1 }, Orientation: { Value: 'Cw180' } } } },
          { Id: 'b', Template: 'Carrot', Components: { BlockObject: { Coordinates: { X: 2, Y: 1, Z: 1 } }, 'Yielder:Cuttable': {} } },
          {
            Id: 'c',
            Template: 'UnstableCore',
            Components: {
              BlockObject: { Coordinates: { X: 3, Y: 1, Z: 1 } },
              TimeActivatedComponent: { IsEnabled: true, CyclesUntilCountdownActivation: 5, DaysUntilActivation: 128, DaysPassed: 0 },
            },
          },
        ]),
      ),
    );
    const byId = Object.fromEntries(map.entities.map((e) => [e.id, e]));
    expect(byId.a.orientation).toBe(180);
    expect(byId.a.category).toBe('terrain');
    expect(byId.b.category).toBe('bush');
    expect(byId.c.category).toBe('explosive');
    expect(byId.c.timeFields.map((t) => t.kind)).toEqual(['cycles', 'duration', 'duration']);
  });

  it('treats objects resting on other objects as supported', () => {
    const map = parseTimber(
      timber(
        world([
          { Id: 'o', Template: 'NaturalOverhang2x1', Components: { BlockObject: { Coordinates: { X: 1, Y: 2, Z: 3 } } } },
          { Id: 't', Template: 'Birch', Components: { BlockObject: { Coordinates: { X: 2, Y: 2, Z: 4 } } } },
        ]),
      ),
    );
    expect(map.issues.filter((i) => i.entityId === 't')).toEqual([]);
  });

  it('does not call a building of unknown size floating when a neighbor below may hold it up', () => {
    const map = parseTimber(
      timber({
        Singletons: { MapSize: { Size: { X: 16, Y: 16 } }, TerrainMap: { Voxels: { Array: flatVoxels(16, 16, 1) } } },
        Entities: [
          { Id: 's', Template: 'StartingLocation', Components: { BlockObject: { Coordinates: { X: 11, Y: 12, Z: 1 } } } },
          { Id: 'lodge', Template: 'MysteryLodge.Folktails', Components: { BlockObject: { Coordinates: { X: 2, Y: 2, Z: 1 } }, Constructible: {} } },
          { Id: 'w', Template: 'MysteryWarehouse.Folktails', Components: { BlockObject: { Coordinates: { X: 3, Y: 2, Z: 3 } } } },
          { Id: 'far', Template: 'MysteryWarehouse.Folktails', Components: { BlockObject: { Coordinates: { X: 12, Y: 12, Z: 3 } } } },
        ],
      }),
    );
    const floating = map.issues.filter((i) => /floating/.test(i.message)).map((i) => i.entityId);
    expect(floating).toEqual(['far']);
  });
});

describe('save timers', () => {
  it('keeps debuggable timers and drops bookkeeping', () => {
    const fields = (template: string, components: Record<string, unknown>) =>
      findTimeFields(components, template).map((t) => `${t.path}=${t.kind}`);
    expect(fields('Dynamite.Folktails', { Dynamite: { IsTriggered: true, TickCounter: 12 }, ConstructionSite: { BuildTimeProgressInHoursKey: 0 } })).toEqual([]);
    expect(fields('Timer.Folktails', { Timer: { TimerIntervalA: { Hours: 5 } } })).toEqual(['Timer.TimerIntervalA.Hours=hours']);
    expect(fields('Chronometer.Folktails', { Chronometer: { StartTime: 6 } })).toEqual(['Chronometer.StartTime=hourOfDay']);
    expect(fields('BeaverAdult', { Character: { DayOfBirth: 3 } })).toEqual([]);
    expect(categorize('Timer.Folktails', {})).toBe('automation');
    expect(fields('Dynamite.Folktails', { Dynamite: { Triggered: false, TickCounter: 0 } })).toEqual([]);
    expect(fields('Carrot', { Pollinatable: { LastPollinationTimestamp: 244.1 } })).toEqual([]);
  });
});

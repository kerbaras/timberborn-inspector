import type { EntityCategory, MapEntity, TimeField, Vec3 } from './types';

const CATEGORY_RULES: [RegExp, EntityCategory][] = [
  [/^Ruin|Relic|UndergroundRuins|AncientAquiferDrill/i, 'ruin'],
  [/WaterSource|Badwater|WaterDump|Seep|Aquifer|BadtideDrain/i, 'water'],
  [/StartingLocation/i, 'start'],
  [/Dynamite|Detonat|Explosive|UnstableCore/i, 'explosive'],
  [/^(Thorns|Blockage|NaturalOverhang|Slope|NaturalDam|GeothermalField)/i, 'terrain'],
  [/^(Timer|Chronometer|Relay|Lever|Memory|Indicator|Counter|Speaker|HttpAdapter|HttpLever|\w*Sensor|\w*Gauge)\b/i, 'automation'],
  [/Bush|Spadderdock|Cattail|Carrot|Sunflower|Succulent|Dandelion|Potato|Wheat|Cassava|Corn|Eggplant|Soybean|Canola|Algae|Mushroom|Kohlrabi|Lily|Reed/i, 'bush'],
  [/^(Pine|Birch|Oak|Maple|ChestnutTree|Mangrove|Tree)|Tree$/i, 'tree'],
  [/Warehouse|Tank|Pile|Stockpile/i, 'storage'],
];

/** Footprints are not in the file; these come from the game's blueprints. */
const FOOTPRINTS: Record<string, [number, number, number]> = {
  ReserveWarehouse: [2, 2, 2],
  ReserveTank: [2, 2, 2],
  ReservePile: [2, 2, 1],
  StartingLocation: [1, 1, 1],
};

const TIME_KEY = /time|timestamp|detonat|delay|countdown|deadline|cooldown|^day|days|hours?$|^cyclesuntil|^ticks$|tickcounter/i;
const CYCLES_KEY = /cycles/i;
/** Bookkeeping that looks like a time but is not one a map author debugs (ages, build progress, job clocks). */
const NOISE_PATH = /BuildTimeProgress|RunningExecutor|DayOfBirth|LastImport|BuilderJob|Demolish|LeftTimeInSeconds|Growth|Progress|Lifetime|Hunger|Thirst|Need|Wellbeing|Gatherable|Yielder|Breeding|Reproduc|Manufactory|WorkingHours|Sleep|Walker|Citizen|Character|Pollinat|Dynamite\.TickCounter/i;
const NOISE_TEMPLATE = /^(Beaver|Bot|Golem)/i;
const DURATION_KEY = /until|passed|elapsed|left|remaining|duration|delay|cooldown|countdown|^days|days$|hours?$/i;
const NOT_TIME_KEY = /^(Growth|Progress)$/i;

export function categorize(template: string, components: Record<string, unknown>): EntityCategory {
  for (const [re, cat] of CATEGORY_RULES) if (re.test(template)) return cat;
  if (Object.keys(components).some((c) => /^WaterSource/.test(c))) return 'water';
  if (Object.keys(components).some((c) => /Dynamite|Detonat/i.test(c))) return 'explosive';
  if ('Cuttable' in components || 'Yielder:Cuttable' in components) return 'tree';
  if (Object.keys(components).some((c) => /Constructi|Building|Workplace/.test(c))) return 'building';
  return 'other';
}

export function parseOrientation(value: unknown): number {
  if (typeof value === 'number') return ((value % 4) + 4) % 4 * 90;
  if (value && typeof value === 'object' && 'Value' in value) return parseOrientation((value as { Value: unknown }).Value);
  if (typeof value === 'string') {
    const m = /Cw(\d+)/i.exec(value);
    if (m) return Number(m[1]) % 360;
  }
  return 0;
}

function readCoords(c: unknown): Vec3 | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  if (typeof o.X !== 'number' || typeof o.Y !== 'number') return null;
  return { x: o.X, y: o.Y, z: typeof o.Z === 'number' ? o.Z : 0 };
}

export function isFootprintKnown(template: string, components: Record<string, unknown>): boolean {
  return (
    template in FOOTPRINTS ||
    /^(RuinColumnH\d|NaturalOverhang\d)/.test(template) ||
    readCoords((components.BlockObject as Record<string, unknown> | undefined)?.Size) !== null
  );
}

function footprintFor(template: string, components: Record<string, unknown>) {
  const known = FOOTPRINTS[template];
  if (known) return { x: known[0], y: known[1], z: known[2] };
  const ruin = /^RuinColumnH(\d+)/.exec(template);
  if (ruin) return { x: 1, y: 1, z: Number(ruin[1]) };
  const overhang = /^NaturalOverhang(\d+)x(\d+)/.exec(template);
  if (overhang) return { x: Number(overhang[1]), y: Number(overhang[2]), z: 1 };
  const size = (components.BlockObject as Record<string, unknown> | undefined)?.Size;
  const s = readCoords(size);
  if (s) return { x: s.x, y: s.y, z: s.z || 1 };
  return { x: 1, y: 1, z: 1 };
}

/** Collects numeric fields whose names look like times (detonation, delays, timestamps). */
export function findTimeFields(components: Record<string, unknown>, template = ''): TimeField[] {
  const out: TimeField[] = [];
  if (NOISE_TEMPLATE.test(template)) return out;
  const walk = (value: unknown, path: string, key: string, depth: number) => {
    if (depth > 6) return;
    if (typeof value === 'number') {
      if (TIME_KEY.test(key) && !NOT_TIME_KEY.test(key) && !NOISE_PATH.test(path)) {
        const kind: TimeField['kind'] = /tick/i.test(key)
          ? 'ticks'
          : /^Chronometer\.(Start|End)Time/i.test(path)
            ? 'hourOfDay'
            : /^hours$/i.test(key)
              ? 'hours'
              : CYCLES_KEY.test(key)
                ? 'cycles'
                : DURATION_KEY.test(key)
                  ? 'duration'
                  : 'timestamp';
        out.push({ path, value, kind });
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => walk(v, `${path}[${i}]`, key, depth + 1));
      return;
    }
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, k, depth + 1);
    }
  };
  walk(components, '', '', 0);
  return out;
}

export function readEntities(raw: unknown): MapEntity[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e, i) => {
    const obj = (e ?? {}) as Record<string, unknown>;
    const template = String(obj.Template ?? obj.TemplateName ?? 'Unknown');
    let components = (obj.Components ?? {}) as Record<string, unknown>;
    // Some older saves store components as an array of { Name, ... } objects.
    if (Array.isArray(components)) {
      components = Object.fromEntries(
        (components as Record<string, unknown>[]).map((c, j) => [String(c.Name ?? c.Type ?? j), c]),
      );
    }
    const block = components.BlockObject as Record<string, unknown> | undefined;
    return {
      id: String(obj.Id ?? `entity-${i}`),
      template,
      category: categorize(template, components),
      position: readCoords(block?.Coordinates),
      orientation: parseOrientation(block?.Orientation),
      footprint: footprintFor(template, components),
      components,
      timeFields: findTimeFields(components, template),
    };
  });
}

import { arrayText, parseNumberArray } from './arrays';
import type { Overlay, OverlayKey } from './types';

interface OverlaySpec {
  key: OverlayKey;
  label: string;
  singleton: RegExp;
  fields: string[];
  combine: 'sum' | 'max';
}

const SPECS: OverlaySpec[] = [
  { key: 'water', label: 'Water depth', singleton: /^WaterMap/, fields: ['WaterColumns', 'WaterDepths', 'Depths'], combine: 'sum' },
  { key: 'moisture', label: 'Soil moisture', singleton: /^SoilMoisture/, fields: ['MoistureLevels'], combine: 'max' },
  {
    key: 'contamination',
    label: 'Contamination',
    singleton: /^SoilContamination/,
    fields: ['ContaminationLevels', 'ContaminationCandidates'],
    combine: 'max',
  },
  { key: 'evaporation', label: 'Evaporation modifier', singleton: /^WaterEvaporation/, fields: ['EvaporationModifiers'], combine: 'max' },
];

/**
 * Reads per-column simulation arrays. Since 1.0 these hold several stacked
 * levels (`level * area + column`); they are folded to one value per column.
 */
export function readOverlays(singletons: Record<string, unknown>, width: number, depth: number) {
  const area = width * depth;
  const overlays: Partial<Record<OverlayKey, Overlay>> = {};
  for (const spec of SPECS) {
    for (const [name, value] of Object.entries(singletons)) {
      if (!spec.singleton.test(name) || !value || typeof value !== 'object') continue;
      const obj = value as Record<string, unknown>;
      const field = spec.fields.find((f) => arrayText(obj[f]) !== null);
      if (!field) continue;
      const raw = parseNumberArray(arrayText(obj[field])!);
      if (area === 0 || raw.length < area) continue;
      const levels = Math.max(1, Math.floor(raw.length / area));
      const values = new Float32Array(area);
      let max = 0;
      for (let i = 0; i < area; i++) {
        let v = spec.combine === 'sum' ? 0 : -Infinity;
        for (let l = 0; l < levels; l++) {
          const x = raw[l * area + i];
          v = spec.combine === 'sum' ? v + x : Math.max(v, x);
        }
        values[i] = v;
        if (v > max) max = v;
      }
      overlays[spec.key] = { key: spec.key, label: spec.label, source: `${name}.${field}`, levels, values, max };
      break;
    }
  }
  return overlays;
}

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTimber } from '../src/parser';
import { entityMatcher } from '../src/ui/search';

const map = parseTimber(new Uint8Array(readFileSync(new URL('../public/samples/practice-valley.timber', import.meta.url))));
const find = (q: string) => map.entities.filter(entityMatcher(q));

describe('entity search', () => {
  it('finds what stands on a tile', () => {
    expect(find('40, 123').map((e) => e.template)).toContain('WaterSource');
    expect(find('40 123 10').map((e) => e.id)).toContain('b77a1aa5-31a7-4dad-abfc-2c8abdd232e6');
  });

  it('matches nested field names and field:value', () => {
    expect(find('strength')).toHaveLength(20);
    expect(find('specifiedstrength:0.4').length).toBeGreaterThan(0);
    expect(find('specifiedstrength:0.4').every((e) => e.category === 'water')).toBe(true);
    expect(find('strength:12345')).toHaveLength(0);
  });

  it('still matches template and id', () => {
    expect(find('watersource')).toHaveLength(20);
    expect(find('b77a1aa5')).toHaveLength(1);
    expect(find('')).toHaveLength(map.entities.length);
  });
});

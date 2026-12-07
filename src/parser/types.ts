export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type EntityCategory =
  | 'water'
  | 'start'
  | 'tree'
  | 'bush'
  | 'ruin'
  | 'explosive'
  | 'storage'
  | 'building'
  | 'terrain'
  | 'automation'
  | 'other';

export interface TimeField {
  /** Dotted path inside the entity's Components, e.g. `Dynamite.DetonationTime`. */
  path: string;
  value: number;
  /** A point on the game clock, a span of game days, or a count of cycles. */
  kind: 'timestamp' | 'duration' | 'cycles' | 'hours' | 'hourOfDay' | 'ticks';
}

export interface MapEntity {
  id: string;
  template: string;
  category: EntityCategory;
  position: Vec3 | null;
  /** Clockwise rotation in degrees. */
  orientation: number;
  footprint: { x: number; y: number; z: number };
  components: Record<string, unknown>;
  timeFields: TimeField[];
}

/** A per-column map such as water depth, aggregated over the file's stacked levels. */
export interface Overlay {
  key: OverlayKey;
  label: string;
  source: string;
  levels: number;
  /** One value per column, indexed `y * width + x`. */
  values: Float32Array;
  max: number;
}

export type OverlayKey = 'water' | 'moisture' | 'contamination' | 'evaporation';

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: IssueSeverity;
  message: string;
  /** One line on why it matters, for the issues panel. */
  why?: string;
  entityId?: string;
}

export interface GameClock {
  /** Current time as fractional game days since the start, when the file records it. */
  days: number;
  source: string;
}

export interface TimberMap {
  fileName: string;
  gameVersion: string;
  versionTxt: string | null;
  timestamp: string | null;
  metadata: Record<string, unknown>;
  /** Which per-version adapter read the terrain. */
  adapter: string;
  kind: 'map' | 'save';
  width: number;
  /** Map size along the game's Y axis (north-south). */
  depth: number;
  /** Vertical voxel slots per column. */
  layers: number;
  /** Solid voxels, indexed `z * width * depth + y * width + x`. */
  voxels: Uint8Array;
  /** First air voxel above the topmost solid voxel of each column (`y * width + x`). */
  surface: Int16Array;
  overlays: Partial<Record<OverlayKey, Overlay>>;
  entities: MapEntity[];
  /** Singletons with their large arrays summarised, for display. */
  singletons: Record<string, unknown>;
  clock: GameClock | null;
  thumbnail: Uint8Array | null;
  issues: Issue[];
}

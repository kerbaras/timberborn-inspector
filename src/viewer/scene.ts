import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { EntityCategory, MapEntity, OverlayKey, TimberMap } from '../parser';

export type ColorMode = 'height' | OverlayKey;

export interface ColumnInfo {
  x: number;
  y: number;
  z: number;
}

const CATEGORY_STYLE: Record<EntityCategory, { color: number; shape: 'cone' | 'sphere' | 'box' | 'cylinder' | 'flag' }> = {
  tree: { color: 0x2f8f46, shape: 'cone' },
  bush: { color: 0x8e5bd6, shape: 'sphere' },
  ruin: { color: 0x9a9a9a, shape: 'box' },
  water: { color: 0x22b8f0, shape: 'cylinder' },
  start: { color: 0xffc928, shape: 'flag' },
  explosive: { color: 0xff3b30, shape: 'box' },
  storage: { color: 0xe58a2b, shape: 'box' },
  building: { color: 0xf0f0f0, shape: 'box' },
  terrain: { color: 0x7d6a55, shape: 'box' },
  automation: { color: 0xe8d44d, shape: 'box' },
  other: { color: 0xd0d0d0, shape: 'box' },
};

export const CATEGORY_COLORS = Object.fromEntries(
  Object.entries(CATEGORY_STYLE).map(([k, v]) => [k, '#' + v.color.toString(16).padStart(6, '0')]),
) as Record<EntityCategory, string>;

const FACES: { dir: [number, number, number]; corners: [number, number, number][] }[] = [
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] }, // top (+z game)
  { dir: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { dir: [-1, 0, 0], corners: [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]] },
  { dir: [0, 1, 0], corners: [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]] },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
];

function shapeGeometry(shape: string): THREE.BufferGeometry {
  switch (shape) {
    case 'cone':
      return new THREE.ConeGeometry(0.35, 1, 6).translate(0, 0.5, 0);
    case 'sphere':
      return new THREE.SphereGeometry(0.3, 8, 6).translate(0, 0.3, 0);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 12).translate(0, 0.5, 0);
    case 'flag':
      return new THREE.CylinderGeometry(0.12, 0.12, 1, 6).translate(0, 0.5, 0);
    default:
      return new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  }
}

export const HEIGHT_COLORS = ['#5a4630', '#6f9a4a', '#d8d2b0'];
export const OVERLAY_COLORS: Record<OverlayKey, string> = {
  water: '#1e7bff',
  moisture: '#19c2a0',
  contamination: '#c23cff',
  evaporation: '#ff9a1e',
};

export class MapViewer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private root = new THREE.Group();
  private terrain: THREE.Mesh | null = null;
  private water: THREE.Mesh | null = null;
  private faceColumn = new Uint32Array(0);
  private faceZ = new Uint8Array(0);
  private faceTop = new Uint8Array(0);
  private instanced = new Map<EntityCategory, { mesh: THREE.InstancedMesh; entities: MapEntity[] }>();
  private highlight: THREE.LineSegments;
  private selectedEntity: MapEntity | null = null;
  /** Render only while something may be changing, so an idle view costs nothing. */
  private renderUntil = 0;
  private map: TimberMap | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private downAt = { x: 0, y: 0 };

  onPick: (entity: MapEntity | null, column: ColumnInfo | null) => void = () => {};
  onHover: (column: ColumnInfo | null, entity: MapEntity | null) => void = () => {};

  private container: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x1d2126);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.6, 1, 0.35);
    this.scene.add(sun, this.root);
    this.highlight = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }),
    );
    this.highlight.renderOrder = 10;
    this.highlight.visible = false;
    this.scene.add(this.highlight);

    new ResizeObserver(() => this.resize()).observe(container);
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', (e) => this.handleHover(e));
    el.addEventListener('pointerdown', (e) => (this.downAt = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) < 5) this.handleClick(e);
    });
    const wake = () => this.invalidate();
    for (const ev of ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'change', 'click']) window.addEventListener(ev, wake, { passive: true });
    this.controls.addEventListener('change', () => {
      const m = this.map;
      if (m) {
        const t = this.controls.target;
        const clamp = (v: number, hi: number) => Math.min(Math.max(v, 0), hi);
        const shift = new THREE.Vector3(clamp(t.x, m.width) - t.x, clamp(t.y, m.layers) - t.y, clamp(t.z, m.depth) - t.z);
        t.add(shift);
        this.camera.position.add(shift);
      }
      wake();
    });
    this.renderer.setAnimationLoop(() => {
      const moved = this.controls.update();
      if (!moved && performance.now() > this.renderUntil) return;
      this.renderer.render(this.scene, this.camera);
    });
  }

  invalidate(ms = 600) {
    this.renderUntil = Math.max(this.renderUntil, performance.now() + ms);
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Game (x, y, z) to scene coordinates: game Z is up, game Y points north (away from the default camera). */
  private toScene(x: number, y: number, z: number) {
    return new THREE.Vector3(x, z, (this.map?.depth ?? 0) - y);
  }

  load(map: TimberMap, mode: ColorMode) {
    this.map = map;
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.root.clear();
    this.terrain = null;
    this.water = null;
    this.instanced.clear();
    this.selectedEntity = null;
    this.highlight.visible = false;
    this.buildTerrain(map);
    this.applyColors(mode);
    this.buildWater(map);
    this.buildEntities(map);
    this.frame();
  }

  frame() {
    const map = this.map;
    if (!map) return;
    const size = Math.max(map.width, map.depth);
    const center = new THREE.Vector3(map.width / 2, 6, map.depth / 2);
    this.controls.target.copy(center);
    this.controls.minDistance = 3;
    this.controls.maxDistance = size * 2.5;
    this.camera.position.set(center.x, size * 0.75, center.z + size * 0.85);
    this.controls.update();
    this.renderer.setPixelRatio(map.width * map.depth > 128 * 128 ? 1 : Math.min(window.devicePixelRatio, 2));
    this.invalidate();
  }

  private buildTerrain(map: TimberMap) {
    const { width: w, depth: d, layers, voxels } = map;
    const area = w * d;
    const solid = (x: number, y: number, z: number) =>
      x >= 0 && y >= 0 && x < w && y < d && z >= 0 && z < layers && voxels[z * area + y * w + x] === 1;
    const positions: number[] = [];
    const normals: number[] = [];
    const cols: number[] = [];
    const zs: number[] = [];
    const tops: number[] = [];
    for (let z = 0; z < layers; z++) {
      for (let y = 0; y < d; y++) {
        for (let x = 0; x < w; x++) {
          if (voxels[z * area + y * w + x] !== 1) continue;
          for (const face of FACES) {
            const [dx, dy, dz] = face.dir;
            const nx = x + dx;
            const ny = y + dy;
            if (solid(nx, ny, z + dz)) continue;
            const outside = nx < 0 || ny < 0 || nx >= w || ny >= d;
            if (outside && dz === 0 && z >= map.surface[y * w + x]) continue;
            const q = face.corners.map(([cx, cy, cz]) => this.toScene(x + cx, y + cy, z + cz));
            for (const i of [0, 1, 2, 0, 2, 3]) positions.push(q[i].x, q[i].y, q[i].z);
            const n = this.toScene(dx, dy, dz).sub(this.toScene(0, 0, 0));
            for (let i = 0; i < 6; i++) normals.push(n.x, n.y, n.z);
            cols.push(y * w + x);
            zs.push(z);
            tops.push(dz === 1 ? 1 : 0);
          }
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
    this.faceColumn = Uint32Array.from(cols);
    this.faceZ = Uint8Array.from(zs);
    this.faceTop = Uint8Array.from(tops);
    this.terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide }));
    this.root.add(this.terrain);
  }

  applyColors(mode: ColorMode) {
    const map = this.map;
    if (!map || !this.terrain) return;
    const attr = this.terrain.geometry.getAttribute('color') as THREE.BufferAttribute;
    const overlay = mode === 'height' ? undefined : map.overlays[mode];
    const [low, mid, high] = HEIGHT_COLORS.map((h) => new THREE.Color(h));
    const ramp = new THREE.Color(overlay ? OVERLAY_COLORS[overlay.key] : 0);
    const c = new THREE.Color();
    const maxZ = map.surface.reduce((m, h) => Math.max(m, h), 1);
    for (let f = 0; f < this.faceColumn.length; f++) {
      const t = this.faceZ[f] / maxZ;
      if (t < 0.5) c.lerpColors(low, mid, t * 2);
      else c.lerpColors(mid, high, (t - 0.5) * 2);
      if (!this.faceTop[f]) c.multiplyScalar(0.72);
      if (overlay) {
        c.lerp(new THREE.Color(0x777777), 0.55);
        const v = overlay.values[this.faceColumn[f]];
        if (this.faceTop[f] && v > 0 && overlay.max > 0) {
          c.lerp(ramp, 0.35 + 0.65 * Math.min(1, v / overlay.max));
        }
      }
      for (let i = 0; i < 6; i++) attr.setXYZ(f * 6 + i, c.r, c.g, c.b);
    }
    attr.needsUpdate = true;
  }

  private buildWater(map: TimberMap) {
    const water = map.overlays.water;
    if (!water || water.max <= 0) return;
    const positions: number[] = [];
    for (let y = 0; y < map.depth; y++) {
      for (let x = 0; x < map.width; x++) {
        const i = y * map.width + x;
        const depth = water.values[i];
        if (depth <= 0.01) continue;
        const h = map.surface[i] + depth;
        const q = [this.toScene(x, y, h), this.toScene(x + 1, y, h), this.toScene(x + 1, y + 1, h), this.toScene(x, y + 1, h)];
        for (const k of [0, 1, 2, 0, 2, 3]) positions.push(q[k].x, q[k].y, q[k].z);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.computeVertexNormals();
    this.water = new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({ color: 0x2a8cff, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    );
    this.root.add(this.water);
  }

  private entityBox(e: MapEntity) {
    const p = e.position!;
    const rotated = e.orientation === 90 || e.orientation === 270;
    const fx = rotated ? e.footprint.y : e.footprint.x;
    const fy = rotated ? e.footprint.x : e.footprint.y;
    return { p, fx, fy, fz: e.footprint.z };
  }

  private buildEntities(map: TimberMap) {
    const groups = new Map<EntityCategory, MapEntity[]>();
    for (const e of map.entities) {
      if (!e.position) continue;
      const list = groups.get(e.category) ?? [];
      list.push(e);
      groups.set(e.category, list);
    }
    const m = new THREE.Matrix4();
    for (const [cat, list] of groups) {
      const style = CATEGORY_STYLE[cat];
      const mesh = new THREE.InstancedMesh(
        shapeGeometry(style.shape),
        new THREE.MeshLambertMaterial({ color: style.color, emissive: cat === 'water' || cat === 'explosive' ? style.color : 0, emissiveIntensity: 0.35 }),
        list.length,
      );
      list.forEach((e, i) => {
        const { p, fx, fy, fz } = this.entityBox(e);
        const pos = this.toScene(p.x + fx / 2, p.y + fy / 2, p.z);
        let sx = 1, sy = 1, sz = 1;
        if (style.shape === 'box') {
          sx = fx * 0.9;
          sz = fy * 0.9;
          sy = fz * (cat === 'ruin' ? 1 : 0.8);
        } else if (style.shape === 'cylinder') {
          const strength = Number((e.components.WaterSource as Record<string, unknown> | undefined)?.SpecifiedStrength ?? 1);
          sy = 1.5 + Math.min(4, Math.max(0, strength)) * 1.5;
        } else if (style.shape === 'flag') {
          sy = 4;
        } else if (style.shape === 'cone') {
          const growth = Number((e.components.Growable as Record<string, unknown> | undefined)?.GrowthProgress ?? 1);
          sy = 1 + 1.6 * growth;
        }
        m.compose(pos, new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.root.add(mesh);
      this.instanced.set(cat, { mesh, entities: list });
    }
  }

  setCategoryVisible(cat: EntityCategory, visible: boolean) {
    const g = this.instanced.get(cat);
    if (g) g.mesh.visible = visible;
    if (this.selectedEntity?.category === cat) this.highlight.visible = visible;
    this.invalidate();
  }

  setWaterVisible(visible: boolean) {
    if (this.water) this.water.visible = visible;
  }

  select(entity: MapEntity | null, focus = false) {
    this.selectedEntity = entity;
    this.invalidate();
    if (!entity?.position) {
      this.highlight.visible = false;
      return;
    }
    const { p, fx, fy, fz } = this.entityBox(entity);
    const h = Math.max(fz, entity.category === 'start' ? 4 : 1.5);
    const center = this.toScene(p.x + fx / 2, p.y + fy / 2, p.z + h / 2);
    this.highlight.position.copy(center);
    this.highlight.scale.set(fx + 0.2, h + 0.2, fy + 0.2);
    this.highlight.visible = true;
    if (focus) {
      const offset = this.camera.position.clone().sub(this.controls.target);
      offset.setLength(Math.min(offset.length(), 40));
      this.controls.target.copy(center);
      this.camera.position.copy(center).add(offset);
    }
  }

  private intersect(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets: THREE.Object3D[] = [...this.instanced.values()].filter((g) => g.mesh.visible).map((g) => g.mesh);
    if (this.terrain) targets.push(this.terrain);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit || !this.map) return { entity: null, column: null };
    for (const g of this.instanced.values()) {
      if (hit.object === g.mesh && hit.instanceId !== undefined) {
        const entity = g.entities[hit.instanceId];
        const p = entity.position!;
        return { entity, column: { x: p.x, y: p.y, z: p.z } };
      }
    }
    const pt = hit.point.clone().addScaledVector(hit.face!.normal, -0.01);
    const x = Math.floor(pt.x);
    const y = Math.floor(this.map.depth - pt.z);
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.depth) return { entity: null, column: null };
    return { entity: null, column: { x, y, z: Math.floor(pt.y) } };
  }

  private handleHover(e: PointerEvent) {
    const { entity, column } = this.intersect(e);
    this.renderer.domElement.style.cursor = entity ? 'pointer' : 'default';
    this.onHover(column, entity);
  }

  private handleClick(e: PointerEvent) {
    const { entity, column } = this.intersect(e);
    this.onPick(entity, column);
  }
}

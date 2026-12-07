import './style.css';
import { formatGameDays, formatRelative, parseTimber } from './parser';
import type { EntityCategory, MapEntity, OverlayKey, TimberMap } from './parser';
import { esc, fmt, jsonTree } from './ui/dom';
import { CATEGORY_COLORS, MapViewer } from './viewer/scene';
import type { ColorMode, ColumnInfo } from './viewer/scene';

const SAMPLE_URL = `${import.meta.env.BASE_URL}samples/practice-valley.timber`;
const CATEGORY_LABELS: Record<EntityCategory, string> = {
  water: 'Water sources',
  start: 'Starting location',
  explosive: 'Explosives',
  storage: 'Storage',
  building: 'Buildings',
  ruin: 'Ruins',
  tree: 'Trees',
  bush: 'Bushes',
  other: 'Other',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS) as EntityCategory[];
const LIST_LIMIT = 250;

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
  <header>
    <div class="brand">Timberborn Map Inspector</div>
    <label class="btn primary" tabindex="0" id="open">Open .timber<input id="file" type="file" accept=".timber,.json,.zip" hidden /></label>
    <button class="btn" id="sample">Load sample map</button>
    <div id="file-info" class="muted"></div>
  </header>
  <aside id="left"></aside>
  <main id="stage">
    <div id="viewport"></div>
    <div id="hover" class="readout"></div>
    <div id="drop" class="drop hidden">Drop a .timber file to inspect it</div>
    <div id="status" class="status hidden"></div>
  </main>
  <aside id="right"></aside>
`;

function createViewer(): MapViewer | null {
  try {
    return new MapViewer($('#viewport'));
  } catch (err) {
    console.error(err);
    $('#viewport').innerHTML =
      '<p class="no-webgl">The 3D view needs WebGL, which this browser has turned off. The panels still work.</p>';
    return null;
  }
}

const viewer = createViewer();
let map: TimberMap | null = null;
let selected: MapEntity | null = null;
let colorMode: ColorMode = 'height';
let filter = '';
const hidden = new Set<EntityCategory>();

function showStatus(text: string | null, error = false) {
  const el = $('#status');
  el.classList.toggle('hidden', !text);
  el.classList.toggle('error', error);
  el.textContent = text ?? '';
}

async function loadBytes(bytes: Uint8Array, name: string) {
  showStatus(`Reading ${name}…`);
  await new Promise((r) => setTimeout(r, 16));
  try {
    const parsed = parseTimber(bytes, name);
    map = parsed;
    selected = null;
    if (colorMode !== 'height' && !parsed.overlays[colorMode]) colorMode = 'height';
    viewer?.load(parsed, colorMode);
    for (const c of hidden) viewer?.setCategoryVisible(c, false);
    renderLeft();
    renderRight(null, null);
    $('#file-info').innerHTML = `<b>${esc(name)}</b> · ${parsed.kind} · game ${esc(parsed.gameVersion || 'unknown')}`;
    showStatus(null);
  } catch (err) {
    console.error(err);
    showStatus(`Could not read ${name}: ${(err as Error).message}`, true);
  }
}

async function loadSample() {
  showStatus('Downloading sample map…');
  const res = await fetch(SAMPLE_URL);
  await loadBytes(new Uint8Array(await res.arrayBuffer()), 'Practice Valley.timber');
}

async function loadFile(file: File) {
  await loadBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}

function overlayAt(key: OverlayKey, x: number, y: number) {
  const o = map?.overlays[key];
  return o ? o.values[y * map!.width + x] : undefined;
}

function timeText(value: number) {
  const parts = [formatGameDays(value)];
  if (map?.clock) parts.push(formatRelative(value, map.clock.days));
  return parts.join(' · ');
}

function renderLeft() {
  if (!map) return;
  const m = map;
  const counts = new Map<EntityCategory, number>();
  for (const e of m.entities) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  const thumb = m.thumbnail ? URL.createObjectURL(new Blob([m.thumbnail.slice()], { type: 'image/png' })) : null;
  const timed = m.entities.filter((e) => e.timeFields.length > 0);
  const issueCounts = { error: 0, warning: 0, info: 0 };
  for (const i of m.issues) issueCounts[i.severity]++;
  const overlayOptions = (['water', 'moisture', 'contamination', 'evaporation'] as OverlayKey[])
    .filter((k) => m.overlays[k])
    .map((k) => `<option value="${k}">${esc(m.overlays[k]!.label)}${m.overlays[k]!.max > 0 ? '' : ' (empty)'}</option>`)
    .join('');

  $('#left').innerHTML = `
    <section>
      <h3>Map</h3>
      ${thumb ? `<img class="thumb" src="${thumb}" alt="thumbnail" />` : ''}
      <dl class="kv">
        <dt>Size</dt><dd>${m.width} × ${m.depth} × ${m.layers}</dd>
        <dt>Game version</dt><dd>${esc(m.gameVersion || '—')}</dd>
        <dt>Saved</dt><dd>${esc(m.timestamp ?? '—')}</dd>
        <dt>Terrain format</dt><dd>${esc(m.adapter)}</dd>
        <dt>Entities</dt><dd>${m.entities.length}</dd>
        ${m.clock ? `<dt>Game clock</dt><dd>${esc(formatGameDays(m.clock.days))}</dd>` : ''}
      </dl>
    </section>
    <section>
      <h3>View</h3>
      <label class="row">Color terrain by
        <select id="mode"><option value="height">Height</option>${overlayOptions}</select>
      </label>
      ${
        m.overlays.water && m.overlays.water.max > 0
          ? `<label class="row check"><input type="checkbox" id="water-surface" checked /> Water surface</label>`
          : `<p class="hint">This file stores no water yet: the game fills rivers from the water sources when the map loads.</p>`
      }
      ${CATEGORY_ORDER.filter((c) => counts.get(c))
        .map(
          (c) => `<label class="row check"><input type="checkbox" data-cat="${c}" ${hidden.has(c) ? '' : 'checked'} />
          <span class="swatch" style="background:${CATEGORY_COLORS[c]}"></span>${CATEGORY_LABELS[c]}<span class="count">${counts.get(c)}</span></label>`,
        )
        .join('')}
    </section>
    <section>
      <h3>Issues <span class="count">${m.issues.length}</span></h3>
      ${
        m.issues.length === 0
          ? '<p class="muted">No problems found.</p>'
          : `<ul class="issues">${m.issues
              .slice(0, 200)
              .map(
                (i) =>
                  `<li class="${i.severity}" ${i.entityId ? `data-id="${esc(i.entityId)}" tabindex="0"` : ''}><b>${i.severity}</b> ${esc(i.message)}</li>`,
              )
              .join('')}</ul>`
      }
    </section>
    <section>
      <h3>Timers <span class="count">${timed.length}</span></h3>
      ${
        timed.length === 0
          ? `<p class="muted">No timed entities. ${m.kind === 'map' ? 'Map files carry no running timers; detonation times and other countdowns appear in saves.' : ''}</p>`
          : `<ul class="list">${timed
              .sort((a, b) => a.timeFields[0].value - b.timeFields[0].value)
              .map(
                (e) =>
                  `<li data-id="${esc(e.id)}" tabindex="0"><span class="swatch" style="background:${CATEGORY_COLORS[e.category]}"></span>${esc(e.template)}
                  <span class="muted">${esc(e.timeFields[0].path.split('.').pop()!)} ${esc(timeText(e.timeFields[0].value))}</span></li>`,
              )
              .join('')}</ul>`
      }
    </section>
    <section class="grow">
      <h3>Entities</h3>
      <input id="filter" type="search" placeholder="Filter by template, id or component" value="${esc(filter)}" />
      <ul class="list" id="entity-list"></ul>
    </section>
  `;
  renderEntityList();

  $<HTMLSelectElement>('#mode').value = colorMode;
  $<HTMLSelectElement>('#mode').onchange = (e) => {
    colorMode = (e.target as HTMLSelectElement).value as ColorMode;
    viewer?.applyColors(colorMode);
  };
  document.querySelector<HTMLInputElement>('#water-surface')?.addEventListener('change', (e) => {
    viewer?.setWaterVisible((e.target as HTMLInputElement).checked);
  });
  for (const box of document.querySelectorAll<HTMLInputElement>('[data-cat]')) {
    box.onchange = () => {
      const cat = box.dataset.cat as EntityCategory;
      if (box.checked) hidden.delete(cat);
      else hidden.add(cat);
      viewer?.setCategoryVisible(cat, box.checked);
    };
  }
  $<HTMLInputElement>('#filter').oninput = (e) => {
    filter = (e.target as HTMLInputElement).value;
    renderEntityList();
  };
}

function renderEntityList() {
  if (!map) return;
  const q = filter.trim().toLowerCase();
  const matches = map.entities.filter(
    (e) =>
      !q ||
      e.template.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      Object.keys(e.components).some((c) => c.toLowerCase().includes(q)),
  );
  matches.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
  $('#entity-list').innerHTML =
    matches
      .slice(0, LIST_LIMIT)
      .map(
        (e) =>
          `<li data-id="${esc(e.id)}" tabindex="0" class="${selected?.id === e.id ? 'active' : ''}"><span class="swatch" style="background:${CATEGORY_COLORS[e.category]}"></span>${esc(e.template)}
          <span class="muted">${e.position ? `${e.position.x}, ${e.position.y}, ${e.position.z}` : ''}</span></li>`,
      )
      .join('') + (matches.length > LIST_LIMIT ? `<li class="muted more">${matches.length - LIST_LIMIT} more; refine the filter</li>` : '');
}

function columnFacts(x: number, y: number) {
  if (!map) return '';
  if (x < 0 || y < 0 || x >= map.width || y >= map.depth) return '<p class="muted">Outside the map.</p>';
  const rows: [string, string][] = [['Terrain top (first air voxel)', String(map.surface[y * map.width + x])]];
  for (const key of ['water', 'moisture', 'contamination', 'evaporation'] as OverlayKey[]) {
    const v = overlayAt(key, x, y);
    if (v !== undefined) rows.push([map.overlays[key]!.label, fmt(v)]);
  }
  return `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

function waterSourceCard(e: MapEntity) {
  const ws = (e.components.WaterSource ?? {}) as Record<string, unknown>;
  const specified = Number(ws.SpecifiedStrength ?? NaN);
  const current = Number(ws.CurrentStrength ?? NaN);
  const related = Object.entries(e.components).filter(([k]) => /Water|Contamination|Regulator|Flow/i.test(k) && k !== 'WaterSource');
  return `
    <div class="card water">
      <div class="big"><span>Strength</span><b>${Number.isNaN(specified) ? '—' : fmt(specified)}</b></div>
      <dl class="kv">
        <dt>Specified strength</dt><dd>${esc(fmt(ws.SpecifiedStrength ?? '—'))}</dd>
        <dt>Current strength</dt><dd>${esc(fmt(ws.CurrentStrength ?? '—'))}</dd>
        ${Object.entries(ws)
          .filter(([k]) => k !== 'SpecifiedStrength' && k !== 'CurrentStrength')
          .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(fmt(v))}</dd>`)
          .join('')}
      </dl>
      <p class="hint">Specified strength is what the map editor set: how much water the source pushes out at full flow.
      Current strength is the live value the simulation is running at${current === 0 && map?.kind === 'map' ? '; it is 0 in a map file because the simulation has not started yet' : ''}.
      A drought drops it to 0 in a running game.</p>
      ${related.map(([k, v]) => `<h4>${esc(k)}</h4>${jsonTree(v, undefined, true)}`).join('')}
    </div>`;
}

function renderRight(entity: MapEntity | null, column: ColumnInfo | null) {
  const el = $('#right');
  if (!map) {
    el.innerHTML = '';
    return;
  }
  if (entity) {
    const p = entity.position;
    el.innerHTML = `
      <section>
        <h3><span class="swatch" style="background:${CATEGORY_COLORS[entity.category]}"></span>${esc(entity.template)}</h3>
        <dl class="kv">
          <dt>Id</dt><dd class="mono">${esc(entity.id)}</dd>
          <dt>Category</dt><dd>${esc(CATEGORY_LABELS[entity.category])}</dd>
          <dt>Position (x, y, z)</dt><dd>${p ? `${p.x}, ${p.y}, ${p.z}` : '—'}</dd>
          <dt>Orientation</dt><dd>${entity.orientation}°</dd>
          <dt>Footprint</dt><dd>${entity.footprint.x} × ${entity.footprint.y} × ${entity.footprint.z}</dd>
        </dl>
      </section>
      ${entity.category === 'water' ? `<section><h3>Water source</h3>${waterSourceCard(entity)}</section>` : ''}
      ${
        entity.timeFields.length
          ? `<section><h3>Timers</h3><dl class="kv">${entity.timeFields
              .map((t) => `<dt>${esc(t.path)}</dt><dd>${esc(fmt(t.value))}<br><span class="muted">${esc(timeText(t.value))}</span></dd>`)
              .join('')}</dl><p class="hint">Times are game days since the start of the game (fractional part is the time of day).</p></section>`
          : ''
      }
      ${p ? `<section><h3>Column under it</h3>${columnFacts(p.x, p.y)}</section>` : ''}
      <section><h3>Components <span class="count">${Object.keys(entity.components).length}</span></h3>
        <div class="tree">${Object.entries(entity.components)
          .map(([k, v]) => jsonTree(v, k, true))
          .join('')}</div>
      </section>`;
  } else if (column) {
    el.innerHTML = `<section><h3>Column ${column.x}, ${column.y}</h3>${columnFacts(column.x, column.y)}</section>
      <section><p class="muted">Click an entity in the 3D view or the list to inspect its components.</p></section>`;
  } else {
    el.innerHTML = `
      <section><h3>Nothing selected</h3><p class="muted">Click an entity in the 3D view or in the list. Drag to orbit, right-drag to pan, scroll to zoom.</p></section>
      <section><h3>Metadata</h3><div class="tree">${jsonTree(map.metadata, 'map_metadata.json', true)}</div></section>
      <section><h3>Singletons</h3><div class="tree">${Object.entries(map.singletons)
        .map(([k, v]) => jsonTree(v, k))
        .join('')}</div></section>`;
  }
}

function select(entity: MapEntity | null, column: ColumnInfo | null = null, focus = false) {
  selected = entity;
  viewer?.select(entity, focus);
  renderRight(entity, column);
  for (const li of document.querySelectorAll<HTMLElement>('#entity-list li[data-id]')) {
    li.classList.toggle('active', li.dataset.id === entity?.id);
  }
}

if (viewer) viewer.onPick = (entity, column) => select(entity, column);
if (viewer) viewer.onHover = (column, entity) => {
  const el = $('#hover');
  if (!column || !map) {
    el.textContent = '';
    return;
  }
  const water = overlayAt('water', column.x, column.y);
  el.textContent =
    `x ${column.x}  y ${column.y}  top ${map.surface[column.y * map.width + column.x]}` +
    (water ? `  water ${fmt(water)}` : '') +
    (entity ? `  ·  ${entity.template}` : '');
};

$('#left').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
  if (!li || !map) return;
  const entity = map.entities.find((x) => x.id === li.dataset.id);
  if (entity) select(entity, null, true);
});
$('#left').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).dataset.id) {
    e.preventDefault();
    (e.target as HTMLElement).click();
  }
});
$('#open').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('#file').click();
  }
});
$<HTMLInputElement>('#file').onchange = (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) loadFile(file);
};
$('#sample').onclick = () => loadSample();

let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  $('#drop').classList.remove('hidden');
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) $('#drop').classList.add('hidden');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').classList.add('hidden');
  const file = e.dataTransfer?.files[0];
  if (file) loadFile(file);
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') select(null);
  if (e.key === 'f' && !(e.target instanceof HTMLInputElement)) viewer?.frame();
});

loadSample();

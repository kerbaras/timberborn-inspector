import './style.css';
import { formatGameDays, formatRelative, parseTimber } from './parser';
import type { EntityCategory, Issue, MapEntity, OverlayKey, TimberMap, TimeField } from './parser';
import { isFootprintKnown } from './parser/entities';
import { esc, fmt, jsonTree } from './ui/dom';
import { entityMatcher } from './ui/search';
import { CATEGORY_COLORS, HEIGHT_COLORS, MapViewer, OVERLAY_COLORS } from './viewer/scene';
import type { ColorMode, ColumnInfo } from './viewer/scene';

let loadedSample = false;
const SAMPLE_URL = `${import.meta.env.BASE_URL}samples/practice-valley.timber`;
const CATEGORY_LABELS: Record<EntityCategory, string> = {
  water: 'Water sources',
  start: 'Starting location',
  explosive: 'Explosives',
  storage: 'Storage',
  building: 'Buildings',
  ruin: 'Ruins & relics',
  terrain: 'Terrain objects',
  tree: 'Trees',
  bush: 'Bushes & plants',
  automation: 'Automation',
  other: 'Other',
};
const CATEGORY_ORDER = Object.keys(CATEGORY_LABELS) as EntityCategory[];
const LIST_LIMIT = 250;
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const GROUND_HINT = 'Height of the first empty block above the ground, in blocks.';
const OVERLAY_KEYS: OverlayKey[] = ['water', 'moisture', 'contamination', 'evaporation'];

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
let sortedIssues: Issue[] = [];
let activeIssue = -1;
const issueStep = new Map<number, number>();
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
    colorMode = 'height';
    filter = '';
    activeIssue = -1;
    issueStep.clear();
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
  const bytes = new Uint8Array(await res.arrayBuffer());
  loadedSample = true;
  await loadBytes(bytes, 'Practice Valley.timber');
}

async function loadFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  loadedSample = false;
  await loadBytes(bytes, file.name);
}

function overlayAt(key: OverlayKey, x: number, y: number) {
  const o = map?.overlays[key];
  return o ? o.values[y * map!.width + x] : undefined;
}

function timeText(value: number) {
  const parts = [formatGameDays(value)];
  if (map?.clock) parts.unshift(formatRelative(value, map.clock.days));
  return parts.join(' · ');
}

/** One simulation tick in game seconds at normal speed (TickTimeSpec.TickIntervalInSeconds). */
const TICK_SECONDS = 0.6;
const TIME_LABELS: Record<string, string> = { detonationtime: 'Detonates', detonationtimestamp: 'Detonates' };

function timeLabel(path: string) {
  const parts = path.split('.');
  const unitOnly = parts.length > 2 && /^(hours|ticks|days|seconds)$/i.test(parts[parts.length - 1]);
  const key = unitOnly ? parts[parts.length - 2] : parts[parts.length - 1];
  return TIME_LABELS[key.toLowerCase()] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

/** A timestamp in the past is overdue only when it is a deadline, not a record of something that already happened. */
function isOverdue(t: TimeField) {
  return t.kind === 'timestamp' && !isRecord(t) && !!map?.clock && t.value < map.clock.days;
}

function fmtDays(v: number) {
  return v < 1 && v > 0 ? `${fmt(v * 24)} h` : `${fmt(v)} day${v === 1 ? '' : 's'}`;
}

function fieldText(t: TimeField) {
  if (t.kind === 'ticks') return `${fmt(t.value)} ticks`;
  if (t.kind === 'hours') return `${fmt(t.value)} h`;
  if (t.kind === 'hourOfDay') return `${String(Math.floor(t.value)).padStart(2, '0')}:${String(Math.round((t.value % 1) * 60)).padStart(2, '0')} each day`;
  if (t.kind === 'cycles') return `${fmt(t.value)} cycle${t.value === 1 ? '' : 's'}`;
  if (t.kind === 'duration') return fmtDays(t.value);
  if (t.value === 0 && isRecord(t)) return 'never';
  return timeText(t.value);
}

/** A `Last…` timestamp records when something last happened rather than a deadline. */
function isRecord(t: TimeField) {
  return /(^|\.)Last[A-Z][^.]*$/.test(t.path);
}

function activation(e: MapEntity) {
  const a = e.components.TimeActivatedComponent as Record<string, unknown> | undefined;
  if (!a) return null;
  const n = (k: string) => (typeof a[k] === 'number' ? (a[k] as number) : 0);
  const cycles = n('CyclesUntilCountdownActivation');
  const days = n('DaysUntilActivation');
  const passed = n('DaysPassed');
  const verb = e.category === 'explosive' ? 'Explodes' : 'Activates';
  const text = `${a.IsEnabled === false ? 'Off. If enabled: ' : ''}countdown starts after ${fmt(cycles)} cycle${cycles === 1 ? '' : 's'}, then ${verb.toLowerCase()} after ${fmtDays(days)}${passed ? ` (${fmtDays(passed)} passed)` : ''}.`;
  return { verb, text, enabled: a.IsEnabled !== false, sort: 1e6 + cycles * 1000 + days - passed };
}

function explosiveState(e: MapEntity) {
  const d = e.components.Dynamite as Record<string, unknown> | undefined;
  const det = e.components.Detonator as Record<string, unknown> | undefined;
  if (d?.IsTriggered === true || d?.Triggered === true) {
    const ticks = typeof d.TickCounter === 'number' ? d.TickCounter : null;
    return {
      text: `Triggered: explodes on the first tick after this save loads, about ${TICK_SECONDS} s at normal speed.`,
      detail: `${ticks !== null ? `${ticks} ticks of the fuse had run. ` : ''}The game does not save the fuse length (1 tick from a detonator or a chain reaction, 10 or 20 when triggered by hand), so it resets to 0 when the save loads.`,
      live: true,
    };
  }
  if (det?.IsArmed === true)
    return {
      text: 'Armed: its automation signal turned on, which triggers the dynamite it stands on.',
      detail: 'The game arms a detonator when its input turns on, and arming triggers the dynamite under it with a 1-tick fuse. Select that dynamite to see its state.',
      live: true,
    };
  if (d) return { text: 'Not triggered', detail: '', live: false };
  if (det) return { text: 'Not armed', detail: '', live: false };
  return null;
}

function timerSortKey(e: MapEntity) {
  if (explosiveState(e)?.live) return -1e6;
  const act = activation(e);
  if (act) return act.sort;
  const t = e.timeFields[0];
  return t.kind === 'timestamp' ? t.value : 2e6 + t.value;
}

function timerRow(e: MapEntity) {
  const act = activation(e);
  const boom = explosiveState(e);
  const t = e.timeFields[0];
  const overdue = !act && !!t && isOverdue(t);
  const when = boom?.live
    ? `<div class="when overdue"><b>${esc(boom.text)}</b></div>`
    : act
    ? `<div class="when">${act.verb}: ${esc(act.text)}</div>`
    : `<div class="when" title="${esc(t.path)}">${esc(timeLabel(t.path))} ${esc(fieldText(t))}${overdue ? ' <b>overdue</b>' : ''}</div>`;
  return `<li data-id="${esc(e.id)}" tabindex="0" class="timer${overdue ? ' overdue' : ''}${act && !act.enabled ? ' off' : ''}">
    <div><span class="swatch" style="background:${CATEGORY_COLORS[e.category]}"></span>${esc(e.template)} <span class="muted">at ${posText(e)}</span></div>${when}</li>`;
}

function posText(e: MapEntity) {
  return e.position ? `${e.position.x}, ${e.position.y}, ${e.position.z}` : 'no position';
}

function specifiedStrength(e: MapEntity) {
  const v = (e.components.WaterSource as Record<string, unknown> | undefined)?.SpecifiedStrength;
  return typeof v === 'number' ? v : null;
}

function issueRow(issue: Issue, index: number) {
  const copies = issue.entityId ? map!.entities.filter((e) => e.id === issue.entityId) : [];
  const where =
    copies.length > 1
      ? `<span class="muted">${copies.map((e) => `${esc(e.template)} at ${posText(e)}`).join('; ')}. Click again for the next copy.</span>`
      : '';
  return `<li class="${issue.severity}${index === activeIssue ? ' active' : ''}" data-issue="${index}" ${issue.entityId ? 'tabindex="0"' : ''}>
    <b>${issue.severity}</b> ${esc(issue.message)} ${where}${issue.why ? `<span class="why">${esc(issue.why)}</span>` : ''}</li>`;
}

function legend() {
  if (!map) return '';
  if (colorMode === 'height') {
    const top = map.surface.reduce((m, h) => Math.max(m, h), 1);
    return `<div class="legend"><span>0</span><i style="background:linear-gradient(90deg,${HEIGHT_COLORS.join(',')})"></i><span>${top}</span></div>
      <p class="hint">Ground height in blocks.</p>`;
  }
  const o = map.overlays[colorMode];
  if (!o) return '';
  const min = o.values.reduce((m, v) => Math.min(m, v), Infinity);
  if (min === o.max) return `<p class="hint">Every column has ${esc(o.label.toLowerCase())} ${fmt(o.max)}, so the map is one colour.</p>`;
  return `<div class="legend"><span>${fmt(Math.min(0, min))}</span><i style="background:linear-gradient(90deg,#6f6f6f,${OVERLAY_COLORS[colorMode]})"></i><span>${fmt(o.max)}</span></div>`;
}

function renderLeft() {
  if (!map) return;
  const m = map;
  const counts = new Map<EntityCategory, number>();
  for (const e of m.entities) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  const thumb = m.thumbnail ? URL.createObjectURL(new Blob([m.thumbnail.slice()], { type: 'image/png' })) : null;
  const timed = m.entities.filter((e) => e.timeFields.length > 0 || explosiveState(e)?.live);
  const issueCounts = { error: 0, warning: 0, info: 0 };
  for (const i of m.issues) issueCounts[i.severity]++;
  sortedIssues = [...m.issues].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const overlayOptions = OVERLAY_KEYS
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
        <dt>Objects</dt><dd>${m.entities.length}</dd>
        ${m.clock ? `<dt>Game clock</dt><dd>${esc(formatGameDays(m.clock.days))}</dd>` : ''}
      </dl>
    </section>
    <section>
      <h3>View</h3>
      <label class="row">Color terrain by
        <select id="mode"><option value="height">Height</option>${overlayOptions}</select>
      </label>
      <div id="legend">${legend()}</div>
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
      <h3>Issues ${(['error', 'warning', 'info'] as const)
        .filter((s) => issueCounts[s])
        .map((s) => `<span class="pill ${s}">${issueCounts[s]} ${s}${issueCounts[s] > 1 ? 's' : ''}</span>`)
        .join('')}<span class="count">${m.issues.length}</span></h3>
      ${
        m.issues.length === 0
          ? '<p class="muted">No problems found.</p>'
          : `<ul class="issues">${sortedIssues.slice(0, 200).map(issueRow).join('')}</ul>`
      }
    </section>
    <section>
      <h3>Timers ${m.clock ? `<span class="muted now">now: ${esc(formatGameDays(m.clock.days))}</span>` : ''}<span class="count">${timed.length}</span></h3>
      ${
        timed.length === 0
          ? `<p class="muted">No timed entities. ${m.kind === 'map' ? 'Detonation times appear in saves; maps can carry activation countdowns on water sources and unstable cores.' : ''}</p>`
          : `<ul class="list">${timed
              .sort((a, b) => timerSortKey(a) - timerSortKey(b))
              .map(
                (e) =>
                  timerRow(e),
              )
              .join('')}</ul>`
      }
    </section>
    <section class="grow">
      <h3>Objects</h3>
      <input id="filter" type="search" placeholder="Name, id, field, x,y or field:value" value="${esc(filter)}"
        title="Examples: WaterSource · 40, 123 · specifiedstrength:0 · detonation" />
      <ul class="list" id="entity-list"></ul>
    </section>
  `;
  renderEntityList();

  $<HTMLSelectElement>('#mode').value = colorMode;
  $<HTMLSelectElement>('#mode').onchange = (e) => {
    colorMode = (e.target as HTMLSelectElement).value as ColorMode;
    viewer?.applyColors(colorMode);
    $('#legend').innerHTML = legend();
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
  const matches = map.entities.filter(entityMatcher(filter));
  matches.sort(
    (a, b) =>
      CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
      (specifiedStrength(a) ?? 0) - (specifiedStrength(b) ?? 0),
  );
  $('#entity-list').innerHTML =
    matches
      .slice(0, LIST_LIMIT)
      .map(
        (e) =>
          `<li data-id="${esc(e.id)}" tabindex="0" class="${selected?.id === e.id ? 'active' : ''}"><span class="swatch" style="background:${CATEGORY_COLORS[e.category]}"></span>${esc(e.template)}
          <span class="muted">${e.position ? posText(e) : ''}${specifiedStrength(e) !== null ? ` · strength ${fmt(specifiedStrength(e))}` : ''}</span></li>`,
      )
      .join('') +
    (matches.length === 0 ? `<li class="muted more">Nothing matches “${esc(filter)}”.</li>` : '') +
    (matches.length > LIST_LIMIT ? `<li class="muted more">${matches.length - LIST_LIMIT} more; refine the filter</li>` : '');
}

function columnFacts(x: number, y: number) {
  if (!map) return '';
  if (x < 0 || y < 0 || x >= map.width || y >= map.depth) return '<p class="muted">Outside the map.</p>';
  const rows: [string, string][] = [['Ground height', String(map.surface[y * map.width + x])]];
  for (const key of OVERLAY_KEYS) {
    const v = overlayAt(key, x, y);
    if (v !== undefined) {
      const o = map.overlays[key]!;
      rows.push([key === 'water' && o.levels > 1 ? `${o.label} (all ${o.levels} layers added up)` : o.label, fmt(v)]);
    }
  }
  return `<dl class="kv">${rows.map(([k, v]) => `<dt${k === 'Ground height' ? ` title="${GROUND_HINT}"` : ''}>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

function waterSourceCard(e: MapEntity) {
  const ws = (e.components.WaterSource ?? {}) as Record<string, unknown>;
  const specified = Number(ws.SpecifiedStrength ?? NaN);
  const current = Number(ws.CurrentStrength ?? NaN);
  const related = Object.entries(e.components).filter(([k]) => /Water|Contamination|Regulator|Flow/i.test(k) && k !== 'WaterSource');
  return `
    <div class="card water${specified === 0 ? ' warn' : ''}">
      <div class="big"><span>Specified strength</span><b>${Number.isNaN(specified) ? '—' : fmt(specified)}</b></div>
      ${/Badwater/i.test(e.template) ? '<p class="warn-line">Badwater source: the water it pushes out is contaminated.</p>' : ''}
      ${specified === 0 ? '<p class="warn-line">Specified strength is 0: this source adds no water. Set it in the map editor.</p>' : ''}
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
          <dt title="x and y run across the map like the editor's grid; z is the height in blocks.">Position (x, y, z)</dt><dd>${p ? `${p.x}, ${p.y}, ${p.z}` : '—'}</dd>
          <dt>Orientation</dt><dd>${entity.orientation}°</dd>
          <dt>Size (x × y × height)</dt><dd>${entity.footprint.x} × ${entity.footprint.y} × ${entity.footprint.z}${isFootprintKnown(entity.template, entity.components) ? '' : ' <span class="muted" title="The file does not store sizes and this template is not in the inspector\'s list yet.">(assumed)</span>'}</dd>
        </dl>
        <p class="hint">z is height: the block the object stands in, one above the ground.</p>
      </section>
      ${entity.category === 'water' ? `<section><h3>Water source</h3>${waterSourceCard(entity)}</section>` : ''}
      ${explosiveState(entity) ? `<section><h3>Explosive</h3><p class="${explosiveState(entity)!.live ? 'warn-line' : ''}">${esc(explosiveState(entity)!.text)}</p>${explosiveState(entity)!.detail ? `<p class="hint">${esc(explosiveState(entity)!.detail)}</p>` : ''}</section>` : ''}
      ${
        entity.timeFields.length
          ? `<section><h3>Timers</h3>${activation(entity) ? `<p>${esc(activation(entity)!.verb)}: ${esc(activation(entity)!.text)}</p>` : ''}<dl class="kv">${entity.timeFields
              .map((t) => { const late = isOverdue(t); return `<dt title="${esc(t.path)}">${esc(timeLabel(t.path))}</dt><dd class="${late ? 'overdue' : ''}">${esc(fieldText(t))}${late ? ' <b>overdue</b>' : ''}</dd>`; })
              .join('')}</dl>${entity.timeFields.some((t) => t.kind === 'timestamp') ? '<p class="hint">Dates are game days since the start of the game (the fraction is the time of day).</p>' : ''}</section>`
          : ''
      }
      ${p ? `<section><h3>Column under it</h3>${columnFacts(p.x, p.y)}</section>` : ''}
      <section><h3>Components (saved data) <span class="count">${Object.keys(entity.components).length}</span></h3>
        <div class="tree">${Object.entries(entity.components)
          .map(([k, v]) => jsonTree(v, k, true))
          .join('')}</div>
      </section>`;
  } else if (column) {
    el.innerHTML = `<section><h3>Column ${column.x}, ${column.y}</h3>${columnFacts(column.x, column.y)}</section>
      <section><p class="muted">Click an entity in the 3D view or the list to inspect its components.</p></section>`;
  } else {
    el.innerHTML = `
      <section><h3>Nothing selected</h3>
        <ol class="start">
          <li><b>Open .timber</b> above, or drop your map anywhere. ${loadedSample ? 'The sample map is loaded now.' : ''}</li>
          <li>Check <b>Issues</b> on the left for problems the inspector found.</li>
          <li>Pick a layer such as <b>Water sources</b>, or search <code>40, 123</code> or <code>specifiedstrength:0</code>, then click a row to see its properties.</li>
        </ol>
        <p class="muted">Drag to orbit, right-drag to pan, scroll to zoom, F to fit, Esc to clear.</p></section>
      <section><h3>Metadata</h3><div class="tree">${jsonTree(map.metadata, map.kind === 'save' ? 'save_metadata.json' : 'map_metadata.json', true)}</div></section>
      <section><h3>World data (singletons)</h3><div class="tree">${Object.entries(map.singletons)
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
  const shown = colorMode !== 'height' && colorMode !== 'water' ? overlayAt(colorMode, column.x, column.y) : undefined;
  el.textContent =
    `x ${column.x}  y ${column.y}  ground ${map.surface[column.y * map.width + column.x]}` +
    (water || colorMode === 'water' ? `  water ${fmt(water ?? 0)}` : '') +
    (shown !== undefined ? `  ${map.overlays[colorMode as OverlayKey]!.label.toLowerCase()} ${fmt(shown)}` : '') +
    (entity ? `  ·  ${entity.template}` : '');
};

$('#left').addEventListener('click', (e) => {
  if (!map) return;
  const issueLi = (e.target as HTMLElement).closest<HTMLElement>('[data-issue]');
  if (issueLi) {
    const index = Number(issueLi.dataset.issue);
    const issue = sortedIssues[index];
    activeIssue = index;
    for (const li of document.querySelectorAll<HTMLElement>('[data-issue]')) li.classList.toggle('active', li === issueLi);
    const copies = issue.entityId ? map.entities.filter((x) => x.id === issue.entityId) : [];
    if (copies.length) {
      const step = issueStep.get(index) ?? 0;
      issueStep.set(index, step + 1);
      select(copies[step % copies.length], null, true);
    }
    return;
  }
  const li = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
  const entity = li && map.entities.find((x) => x.id === li.dataset.id);
  if (entity) select(entity, null, true);
});
$('#left').addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if ((e.key === 'Enter' || e.key === ' ') && (t.dataset.id || t.dataset.issue)) {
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
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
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
  if (e.key === 'f' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)) viewer?.frame();
});

loadSample();

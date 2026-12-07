export function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function fmt(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** Renders any JSON value as a collapsible tree of <details> elements. */
export function jsonTree(value: unknown, label?: string, open = false): string {
  const key = label === undefined ? '' : `<span class="k">${esc(label)}</span>`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const kind = Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`;
    if (entries.length === 0) return `<div class="leaf">${key} <span class="muted">${kind}</span></div>`;
    return `<details ${open ? 'open' : ''}><summary>${key} <span class="muted">${kind}</span></summary>${entries
      .map(([k, v]) => jsonTree(v, k))
      .join('')}</details>`;
  }
  const cls = typeof value === 'number' ? 'n' : typeof value === 'string' ? 's' : 'b';
  return `<div class="leaf">${key} <span class="${cls}">${esc(typeof value === 'string' ? `"${value}"` : String(value))}</span></div>`;
}

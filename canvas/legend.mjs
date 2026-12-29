/**
 * canvas/legend.mjs — relationship legend. Lists the relationship types in the
 * current graph with their colour and count; clicking one hides or shows it.
 */

import { graph } from '../pipeline/graph.mjs';
import { resolveRelType, getRelStyle, colorToCSS } from '../ontology.mjs';
import { setHiddenRels } from './edges.mjs';

const _hidden = new Set();
let _panel = null, _btn = null, _queued = false;

/** Relationship types present, most common first. */
export function summariseRels(edges) {
  const counts = new Map();
  for (const e of edges) {
    const rel = resolveRelType(e.pid);
    counts.set(rel, (counts.get(rel) ?? 0) + 1);
  }
  return [...counts].map(([rel, count]) => ({
    rel, count, label: getRelStyle(rel).label.toLowerCase(), color: colorToCSS(getRelStyle(rel).color),
  })).sort((a, b) => b.count - a.count);
}

export function initLegend() {
  _panel = document.getElementById('legend-panel');
  _btn   = document.getElementById('legend-btn');
  if (!_panel || !_btn) return;

  _btn.addEventListener('click', () => {
    const open = _panel.hidden;
    _panel.hidden = !open;
    _btn.setAttribute('aria-expanded', String(open));
    _btn.classList.toggle('overlay-active', open || _hidden.size > 0);
  });
  _panel.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.rel) {
      _hidden.has(btn.dataset.rel) ? _hidden.delete(btn.dataset.rel) : _hidden.add(btn.dataset.rel);
    } else {
      // "Show all" / "Hide all"
      const all = summariseRels(graph.edges.values()).map(r => r.rel);
      const hideAll = _hidden.size === 0;
      _hidden.clear();
      if (hideAll) all.forEach(r => _hidden.add(r));
    }
    setHiddenRels(_hidden);
    _render();
  });

  graph.on('edge:added', _queueRender);
  graph.on('graph:cleared', () => { _hidden.clear(); setHiddenRels(_hidden); _queueRender(); });
}

function _queueRender() {
  if (_queued) return;
  _queued = true;
  requestAnimationFrame(() => { _queued = false; _render(); });
}

function _render() {
  const rels = summariseRels(graph.edges.values());
  _btn.hidden = !rels.length;
  if (!rels.length) { _panel.hidden = true; _btn.setAttribute('aria-expanded', 'false'); }
  _panel.innerHTML = `
    <button class="lg-all">${_hidden.size ? 'Show all' : 'Hide all'}</button>
    ${rels.map(r => `
      <button class="lg-row" data-rel="${r.rel}" aria-pressed="${!_hidden.has(r.rel)}">
        <span class="lg-line" style="background:${r.color}"></span>
        <span class="lg-lbl">${r.label}</span>
        <span class="lg-cnt">${r.count}</span>
      </button>`).join('')}`;
}

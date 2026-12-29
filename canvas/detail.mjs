/**
 * detail.mjs — Bloomberg Terminal–style entity detail panel.
 *
 * Ontology labels are full words (Person, Country, located in…).
 * Button labels are words; the shortcut lives in the tooltip.
 *
 * Events dispatched on document:
 *   detail:navigate  { qid }
 *   detail:expand    { qid }
 *   detail:pin       { qid }
 *   detail:step      { dir }   previous (-1) / next (1) node
 *   detail:closed    { qid }   closed from the panel itself
 */

import { getEntityStyle, colorToCSS, getRelStyle, resolveRelType } from '../ontology.mjs';
import { getCrossDocEntities, getDocMeta } from '../pipeline/local-graph.mjs';

let _panel      = null;
let _backdrop   = null;
let _currentQid = null;

export function initDetail() {
  _panel    = document.getElementById('detail-panel');
  _backdrop = document.getElementById('detail-backdrop');
  if (!_panel) return;
  _panel.addEventListener('click', _handleClick);
  _panel.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.dp-conn')) {
      e.preventDefault();
      _handleClick(e);
    }
  });
  // Tap backdrop to dismiss on mobile
  _backdrop?.addEventListener('click', _requestClose);
}

export function showDetail(node, edges, graphGetNode) {
  if (!_panel) return;
  _currentQid = node.qid;

  // Vault notes get their own panel layout
  if (node.type === 'vault-note') {
    return _showVaultDetail(node, edges, graphGetNode);
  }

  const style     = getEntityStyle(node.type ?? 'default');
  const typeLabel = style.label;
  const typeColor = colorToCSS(style.color);

  // Source badge
  const src      = node._source ?? 'wikidata';
  const srcIcon  = node._sourceIcon ?? '◇';
  const srcLabel = { wikidata: 'Wikidata', liquipedia: 'Liquipedia', reddit: 'Reddit', youtube: 'YouTube', local: 'Local' }[src] ?? src;

  const canExpand = /^Q\d+$/.test(node.qid) || !!node.wikidata;

  const connections = edges
    .map(e => {
      const nQid     = e.from === node.qid ? e.to : e.from;
      const neighbor = graphGetNode(nQid);
      const nType    = getEntityStyle(neighbor?.type ?? 'default').label;
      return {
        qid:      nQid,
        label:    neighbor?.label ?? nQid,
        relLabel: e.relLabel || 'related to',
        type:     nType,
        relColor: colorToCSS(getRelStyle(resolveRelType(e.pid)).color),
      };
    })
    .filter(c => c.label);

  // Geo section
  const geoHtml = node._geo ? `
    <div class="dp-row">
      <span class="dp-key">Location</span>
      <span class="dp-val dp-val-dim">${node._geo.lat.toFixed(4)}, ${node._geo.lon.toFixed(4)}</span>
    </div>` : '';

  // Cross-document entity occurrences (IA-01)
  const crossDocIds  = node.wikidata ? getCrossDocEntities(node.wikidata) : [];
  const otherDocIds  = crossDocIds.filter(id => id !== node._docId);
  const crossDocHtml = otherDocIds.length
    ? `<div class="dp-row">
        <span class="dp-key">Also in</span>
        <span class="dp-val dp-val-crossdoc">${
          otherDocIds.map(id => {
            const meta = getDocMeta(id);
            return `<span class="dp-crossdoc-pill" data-action="navigate-doc" data-doc-id="${_esc(id)}">${_esc(meta?.title ?? id)}</span>`;
          }).join('')
        }</span>
      </div>`
    : '';

  // Wiki link
  const wikiHtml = node._wikiUrl ? `
    <div class="dp-row">
      <span class="dp-key">Wikipedia</span>
      <span class="dp-val"><a href="${_esc(node._wikiUrl)}" target="_blank" style="color:#00ccff;text-decoration:none">Open article ↗</a></span>
    </div>` : '';

  // External URL (Liquipedia, Reddit, YouTube)
  const extHtml = node.url && !node._wikiUrl ? `
    <div class="dp-row">
      <span class="dp-key">Link</span>
      <span class="dp-val"><a href="${_esc(node.url)}" target="_blank" style="color:#ff6600;text-decoration:none">View on ${_esc(srcLabel)} ↗</a></span>
    </div>` : (node.url && node._wikiUrl ? `
    <div class="dp-row">
      <span class="dp-key">Source</span>
      <span class="dp-val"><a href="${_esc(node.url)}" target="_blank" style="color:#ff6600;text-decoration:none">${_esc(srcLabel)} ↗</a></span>
    </div>` : '');

  _panel.innerHTML = `
    <div class="dp-terminal">

      <div class="dp-header" style="border-left:3px solid ${typeColor}">
        ${src === 'local' || src === 'explore' ? '' : `<span class="dp-qid-code">${_esc(node.qid)}</span>`}
        <span class="dp-type-label" style="color:${typeColor}">${_esc(typeLabel)}</span>
        <span class="dp-source-badge" data-src="${_esc(src)}">${srcIcon} ${_esc(srcLabel).toUpperCase()}</span>
        <div class="dp-header-actions">
          <button class="dp-key-btn" data-action="prev" title="Previous node (Shift+Tab or [)" aria-label="Previous node">‹</button>
          <button class="dp-key-btn" data-action="next" title="Next node (Tab or ])" aria-label="Next node">›</button>
          <button class="dp-key-btn" data-action="pin" title="Pin or unpin (X)">Pin</button>
          ${canExpand ? '<button class="dp-key-btn" data-action="expand" title="Add its Wikidata neighbours (E)">Expand</button>' : ''}
          <button class="dp-key-btn dp-close-btn" data-action="close" title="Close (Esc)" aria-label="Close details">✕</button>
        </div>
      </div>

      <div class="dp-entity-title">${_esc((node.label ?? node.qid).toUpperCase())}</div>

      ${node.image
        ? `<div class="dp-img-wrap"><img class="dp-img" src="${_esc(node.image)}" alt="" loading="lazy"></div>`
        : ''}

      <div class="dp-rows">
        <div class="dp-row">
          <span class="dp-key">Type</span>
          <span class="dp-val">${_esc(node.instanceofLabel || typeLabel)}</span>
        </div>
        ${node.description ? `
        <div class="dp-row">
          <span class="dp-key">About</span>
          <span class="dp-val dp-val-desc">${_esc(node.description)}</span>
        </div>` : ''}
        ${node.metrics && Object.keys(node.metrics).length ? `
        <div class="dp-section-hdr">Metrics</div>
        ${Object.entries(node.metrics).slice(0, 6).map(([k, v]) => `
        <div class="dp-row">
          <span class="dp-key">${_esc(k)}</span>
          <span class="dp-val dp-val-orange">${_esc(String(v))}</span>
        </div>`).join('')}` : ''}
        ${geoHtml}
        ${crossDocHtml}
        ${wikiHtml}
        ${extHtml}
        <div class="dp-row">
          <span class="dp-key">Connections</span>
          <span class="dp-val dp-val-orange">${connections.length}</span>
        </div>
      </div>

      ${connections.length ? `
        <div class="dp-section-hdr">Connections</div>
        <ul class="dp-conn-list">
          ${connections.map(c => `
            <li class="dp-conn" role="button" tabindex="0" data-action="navigate" data-qid="${_esc(c.qid)}">
              <span class="dp-conn-type">${_esc(c.type)}</span>
              <span class="dp-conn-rel" style="--rel:${c.relColor}">${_esc(c.relLabel)}</span>
              <span class="dp-conn-label">${_esc(c.label)}</span>
            </li>
          `).join('')}
        </ul>
      ` : `<div class="dp-empty-msg">No connections yet.${canExpand ? ' Press E to add its Wikidata neighbours.' : ''}</div>`}

    </div>
  `;

  _panel.classList.add('open');
  _backdrop?.classList.add('open');
}

// ── Vault note panel ─────────────────────────────────────────────────────────

function _showVaultDetail(node, edges, graphGetNode) {
  const connections = edges
    .map(e => {
      const nId      = e.from === node.qid ? e.to : e.from;
      const neighbor = graphGetNode(nId);
      return { id: nId, label: neighbor?.label ?? nId };
    })
    .filter(c => c.label);

  const tagsHtml = (node.tags ?? []).length
    ? `<div class="dp-row">
        <span class="dp-key">Tags</span>
        <span class="dp-val">${node.tags.map(t =>
          `<span class="dp-tag-pill">${_esc(t)}</span>`
        ).join(' ')}</span>
      </div>`
    : '';

  const dateHtml = node.date
    ? `<div class="dp-row">
        <span class="dp-key">Updated</span>
        <span class="dp-val dp-val-dim">${_esc(node.date)}</span>
      </div>`
    : '';

  _panel.innerHTML = `
    <div class="dp-terminal dp-vault">

      <div class="dp-header">
        <span class="dp-qid-code">${_esc(node.id)}</span>
        <span class="dp-type-label">garden note</span>
        <span class="dp-source-badge" data-src="vault">◈ GARDEN</span>
        <div class="dp-header-actions">
          <button class="dp-key-btn" data-action="pin"   title="Pin">Pin</button>
          <button class="dp-key-btn dp-close-btn" data-action="close" aria-label="Close details">✕</button>
        </div>
      </div>

      <div class="dp-entity-title">${_esc((node.label ?? node.id).toUpperCase())}</div>

      ${node.image
        ? `<div class="dp-img-wrap"><img class="dp-img" src="${_esc(node.image)}" alt="" loading="lazy"></div>`
        : ''}

      <div class="dp-rows">
        ${node.description ? `
        <div class="dp-row">
          <span class="dp-key">About</span>
          <span class="dp-val dp-val-desc">${_esc(node.description)}</span>
        </div>` : ''}
        ${tagsHtml}
        ${dateHtml}
        <div class="dp-row">
          <span class="dp-key">Connections</span>
          <span class="dp-val dp-val-orange">${connections.length}</span>
        </div>
      </div>

      ${connections.length ? `
        <div class="dp-section-hdr">Linked notes</div>
        <ul class="dp-conn-list">
          ${connections.map(c => `
            <li class="dp-conn" role="button" tabindex="0" data-action="navigate" data-qid="${_esc(c.id)}">
              <span class="dp-conn-rel">→</span>
              <span class="dp-conn-label">${_esc(c.label)}</span>
            </li>
          `).join('')}
        </ul>
      ` : `<div class="dp-empty-msg">&gt; No linked notes<br>&gt; Add [[WikiLinks]] in the vault</div>`}

      ${node.noteUrl ? `
        <div class="dp-vault-cta">
          <a href="${_esc(node.noteUrl)}" target="_blank" class="dp-read-link">Read full note ↗</a>
        </div>
      ` : ''}

      <div class="dp-footer">garden  ·  ${_esc(node.id)}</div>
    </div>
  `;

  _panel.classList.add('open');
  _backdrop?.classList.add('open');
}

export function hideDetail() {
  if (!_panel) return;
  _panel.classList.remove('open');
  _backdrop?.classList.remove('open');
  _currentQid = null;
}

export function getCurrentQid() { return _currentQid; }

/** Hide, and let the host clear its selection state too. */
function _requestClose() {
  const qid = _currentQid;
  hideDetail();
  document.dispatchEvent(new CustomEvent('detail:closed', { detail: { qid } }));
}

function _handleClick(e) {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;
  if (a === 'close')    return _requestClose();
  if (a === 'prev' || a === 'next') return document.dispatchEvent(new CustomEvent('detail:step', { detail: { dir: a === 'next' ? 1 : -1 } }));
  if (a === 'expand')   return document.dispatchEvent(new CustomEvent('detail:expand',   { detail: { qid: _currentQid } }));
  if (a === 'pin')      return document.dispatchEvent(new CustomEvent('detail:pin',      { detail: { qid: _currentQid } }));
  if (a === 'navigate') return document.dispatchEvent(new CustomEvent('detail:navigate', { detail: { qid: t.dataset.qid } }));
  if (a === 'navigate-doc') return document.dispatchEvent(new CustomEvent('detail:navigate-doc', { detail: { docId: t.dataset.docId } }));
}

function _esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

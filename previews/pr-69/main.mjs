/**
 * main.mjs — cognitive interface orchestrator.
 *
 * Modes:
 *   Discovery  — wander the graph, nodes pulse for attention
 *   Detail     — click a node → side panel with facts + connections
 *   Expansion  — double-click → load neighbors, grow the graph
 */

import { initScene, onNodeClick, onNodeDblClick, onNodeHover,
         focusOn, frameNodes, getCamera, getRenderer, getScene,
         setVisibleFraction,
         addTick, tickHover,
         isCameraLocked } from './canvas/scene.mjs';
import { addNodeMesh, getNodeMesh, setNodeState, removeNodeMesh, tickLabels,
         updateNodeDegree, dimAllExcept, clearDim,
         setNodeColorOverride, clearNodeColorOverrides } from './canvas/nodes.mjs';
import { addEdgeLine, syncEdgePositions, clearEdgesFor, tickEdges } from './canvas/edges.mjs';
import { placeNode, runForceRelax, getPosition, setPosition } from './canvas/layout.mjs';
import { graph }                                                from './pipeline/graph.mjs';
import { getEntityCore, getEntityNeighbors }                   from './pipeline/knowledge.mjs';
import { resolve }                                              from './pipeline/resolver.mjs';
import { inputBus }                                            from './pipeline/input.mjs';
import { initDetail, showDetail, hideDetail, getCurrentQid }   from './canvas/detail.mjs';
import { initTooltip, showTooltip, hideTooltip }               from './canvas/tooltip.mjs';
import { pushCrumb, getCrumbs }                                from './canvas/breadcrumb.mjs';
import { log }                                                  from './logger.mjs';
import { resolveEntityType }                                    from './ontology.mjs';
import { loadLocalDoc, LIBRARY, getDocMeta }                   from './pipeline/local-graph.mjs';
import { initReport, hideReport, isReportVisible,
         scrollToCluster } from './canvas/report.mjs';
import { initSlides, hideSlides, isSlidesVisible,
         nextSlide, prevSlide } from './canvas/slides.mjs';
import { sourceManager }                                       from './pipeline/sources/source-manager.mjs';
import { LiquipediaSource }                                    from './pipeline/sources/liquipedia.mjs';
import { RedditSource }                                        from './pipeline/sources/reddit.mjs';
import { YouTubeSource }                                       from './pipeline/sources/youtube.mjs';
import { enrichNode }                                          from './pipeline/enrichment.mjs';
import { toggleCausalLayout, isCausalMode, resetCausalLayout } from './canvas/causal-layout.mjs';
import { initNarrative, toggleNarrative, narrativeNext,
         narrativePrev, stopNarrative, isNarrativeActive,
         loadTour }                                            from './canvas/narrative.mjs';
import { registerLLM,
         registerLLMDisambiguate, validateBrief }             from './pipeline/explore.mjs';
import { mountExploreUI }                                     from './canvas/explore-ui.mjs';
import { mountSettings, toggleSettings }                      from './canvas/settings.mjs';
import { initScenePainter, clearAllSlides,
         tickScenePainter }                                  from './canvas/scene-painter.mjs';
import { EMBED_MODE, signalReady }                           from './embed.mjs';
import { getActiveBrief, getActivePatches, setActiveBrief, setActivePatches,
         getLastLoadedDocId, setLastLoadedDocId, getCurrentDocMeta, setCurrentDocMeta,
         getBriefMode, setBriefMode } from './canvas/app-state.mjs';
import { initBriefController, showBrief, toggleReportMode } from './canvas/brief-controller.mjs';
import { initSessionManager, toggleSessionsDrawer } from './canvas/session-manager.mjs';
import { exportCanvasPNG, exportAssets } from './canvas/export.mjs';
import { toast } from './canvas/toast.mjs';
import { initLegend } from './canvas/legend.mjs';
import { initPaintOrchestrator, triggerGlobalPaint, updatePaintHUD,
         toggleCameraLock, cycleStrategy } from './canvas/paint-orchestrator.mjs';
import { runExploration, runExpand, runRethink,
         showLoader, hideLoader } from './canvas/exploration-pipeline.mjs';

// ── Init ──────────────────────────────────────────────────────────────────────

const container = document.getElementById('theScene');

// ── Register external sources ─────────────────────────────────────────────────
sourceManager.register(new LiquipediaSource());
sourceManager.register(new RedditSource());
sourceManager.register(new YouTubeSource());

requestAnimationFrame(() => {
  initScene(container);
  initScenePainter(getScene());   // must come after initScene so the Three.js canvas exists
  addTick(tickScenePainter);
  addTick(() => tickLabels(getCamera(), container.clientWidth, container.clientHeight));
  addTick(() => tickEdges(getCamera(), getCurrentQid()));
  setVisibleFraction(_uncoveredFraction);
  initLegend();
  graph.on('graph:cleared', _onGraphCleared);
  initDetail();
  initTooltip();
  initReport();
  initSlides();

  // Restore persisted brief-mode preference
  setBriefMode(sessionStorage.getItem('kv.briefMode') === 'reader' ? 'reader' : 'slides');

  initBriefController();
  initPaintOrchestrator();
  initSessionManager({
    onRestoreComplete: session => {
      if (session.brief) {
        showBrief(session.brief);
        _renderClusterPills(session.brief);
        _updateStatsStrip(session.brief);
      }
      _frameAll();
      _overlayMode = null;
      _updateOverlayBtns();
      updateFnBar();
    },
  });

  initNarrative(focusEntity);
  updateFnBar();
  _renderSourceToggles();

  // ── Mount explore UI ──────────────────────────────────────────────────────
  mountExploreUI({
    container: '#explore-slot',
    onExpand:  runExpand,
    onRethink: runRethink,
  });

  // Mount settings panel (suppressed in embed mode — keys live in the host CF)
  if (!EMBED_MODE) {
    mountSettings();
    document.getElementById('settings-btn')
      ?.addEventListener('click', () => toggleSettings());
  }

  // ── Zero state ───────────────────────────────────────────────────────────
  const _zsEl = document.getElementById('zero-state');
  document.body.classList.add('is-empty');
  function _dismissZeroState() {
    document.body.classList.remove('is-empty');
    _zsEl?.classList.add('zs-out');
  }
  // Something failed before anything was drawn: back to the start, not a blank canvas
  _returnToStart = seed => {
    document.body.classList.add('is-empty');
    _zsEl?.classList.remove('zs-out');
    const inp = document.getElementById('zs-input');
    if (inp && seed) { inp.value = seed; inp.focus(); }
  };

  function _zsSubmit() {
    const inp = document.getElementById('zs-input');
    const val = inp?.value.trim();
    if (!val) return;
    _dismissZeroState();
    inputBus.push(val, 'zero-state');
  }
  document.getElementById('zs-submit')?.addEventListener('click', _zsSubmit);
  document.getElementById('zs-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') _zsSubmit();
  });
  document.querySelectorAll('.zs-seed').forEach(btn => {
    btn.addEventListener('click', () => {
      openLibraryDoc(btn.dataset.lib);
    });
  });
  document.getElementById('zs-library')?.addEventListener('click', () => toggleLibrary(true));
  // Dismiss on any node load (library path, Wikidata path, LLM path)
  graph.on('node:added', _dismissZeroState);
  // Boot ritual: show terminal handshake, then reveal explore UI
  const _bootEl = document.getElementById('zs-boot');
  const _zsBody = _zsEl?.querySelector('.zs-body');
  let _booted = false;
  function _endBoot() {
    if (_booted) return;
    _booted = true;
    _bootEl?.classList.add('zs-boot-out');
    _zsBody?.classList.add('zs-body-visible');
    setTimeout(() => {
      _bootEl?.remove();
      if (document.body.classList.contains('is-empty') && document.activeElement === document.body
          && matchMedia('(hover: hover)').matches) document.getElementById('zs-input')?.focus();
    }, 320);
  }
  // The handshake plays once per tab, and any input skips it
  const _seenBoot = sessionStorage.getItem('kv.booted');
  try { sessionStorage.setItem('kv.booted', '1'); } catch {}
  setTimeout(_endBoot, _seenBoot ? 0 : 2000);
  _zsEl?.addEventListener('pointerdown', _endBoot, { once: true });
  document.addEventListener('keydown', _endBoot, { once: true });

  // Register Gemini as default LLM provider if key is set (standalone only)
  if (!EMBED_MODE) _tryRegisterGemini();

  // Embed mode: signal ready to parent, then process any queued seed
  if (EMBED_MODE) {
    signalReady();
    if (window.__kaaro_embed_seed) {
      inputBus.push(window.__kaaro_embed_seed, 'embed');
      window.__kaaro_embed_seed = null;
    }
  }

  document.getElementById('overlay-sent-btn')?.addEventListener('click', () => _applyOverlay('sentiment'));
  document.getElementById('overlay-tier-btn')?.addEventListener('click', () => _applyOverlay('tier'));
  _initMoreMenu();
  _trackHudHeight();

  // Hover → tooltip
  let _hoveredQid = null;
  addTick(tickHover);
  onNodeHover(qid => {
    if (qid === _hoveredQid) return;
    _hoveredQid = qid;
    if (!qid) { hideTooltip(); return; }
    const node = graph.getNode(qid);
    if (!node) return;
    const rect = container.getBoundingClientRect();
    // position is approximate — tooltip follows pointermove anyway
    showTooltip(node, rect.left + rect.width / 2, rect.top + 40);
  });

  // ── Graph → canvas ──────────────────────────────────────────────────────────

  graph.on('node:added', node => {
    addNodeMesh(node);
    setNodeState(node.qid, node._state ?? 'unvisited');
  });

  graph.on('edge:added', edge => {
    addEdgeLine(edge);
    syncEdgePositions();
    // Update glow-ring size for both endpoints to reflect degree centrality
    updateNodeDegree(edge.from, graph.getEdgesFor(edge.from).length);
    updateNodeDegree(edge.to,   graph.getEdgesFor(edge.to).length);
  });

  // ── Deeplink: ?lib=<doc-id> ─────────────────────────────────────────────────
  const _deeplinkId = new URLSearchParams(location.search).get('lib');
  if (_deeplinkId) {
    openLibraryDoc(_deeplinkId);
  }
});

let _returnToStart = () => {};

// ── Layout awareness ──────────────────────────────────────────────────────────

/** How much of the canvas height, from the top, no panel is covering. */
function _uncoveredFraction() {
  const h = container.clientHeight || 1;
  let covered = isSlidesVisible() ? document.getElementById('slides-wrap')?.offsetHeight ?? 0 : 0;
  const detail = document.getElementById('detail-panel');
  if (detail?.classList.contains('open') && matchMedia('(max-width: 768px)').matches) {
    // The sheet also covers the action bar below the canvas
    const below = window.innerHeight - container.getBoundingClientRect().bottom;
    covered = Math.max(covered, detail.offsetHeight - below);
  }
  return 1 - covered / h;
}

function _frameAll() {
  frameNodes([...graph.nodes.keys()].map(getNodeMesh).filter(Boolean));
}

/** Drawers sit on top of the action bar, whose height changes with the viewport. */
function _trackHudHeight() {
  const bar = document.querySelector('.hud-bar');
  if (!bar) return;
  const sync = () => document.documentElement.style.setProperty(
    '--hud-h', `${Math.round(window.innerHeight - bar.getBoundingClientRect().top)}px`);
  new ResizeObserver(sync).observe(bar);
  window.addEventListener('resize', sync);
  sync();
}

function _initMoreMenu() {
  const btn  = document.getElementById('more-btn');
  const menu = document.getElementById('more-menu');
  if (!btn || !menu) return;
  btn.addEventListener('click', () => _toggleMore());
  // Source toggles are switches: keep the menu open for those only
  menu.addEventListener('click', e => {
    if (e.target.closest('button') && !e.target.closest('#source-toggles')) _toggleMore(false);
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) _toggleMore(false);
  });
  const on = (id, fn) => document.getElementById(id)?.addEventListener('click', fn);
  on('tour-btn',   () => { toggleNarrative(); updateFnBar(); });
  on('causal-btn', _toggleCausal);
  on('png-btn',    exportCanvasPNG);
  on('bundle-btn', exportAssets);
  on('help-btn',   _openHelp);
}

function _toggleMore(force) {
  const menu = document.getElementById('more-menu');
  if (!menu) return;
  menu.hidden = force === undefined ? !menu.hidden : !force;
  document.getElementById('more-btn')?.setAttribute('aria-expanded', String(!menu.hidden));
  if (!menu.hidden) menu.querySelector('button')?.focus();
}

function _openHelp() {
  const d = document.getElementById('help-dialog');
  if (d && !d.open) d.showModal();
}

function _toggleCausal() {
  if (!getCurrentQid()) clearDim();
  toggleCausalLayout();
  updateFnBar();
}

// ── Loading state ─────────────────────────────────────────────────────────────

const _loadingCore      = new Set();
const _loadingNeighbors = new Set();
const _expanded         = new Set(); // QIDs whose neighbors have been fetched
const _pinned           = new Set();

/** The state a node returns to when it is no longer focused. */
function _restState(qid) {
  return _pinned.has(qid) ? 'pinned' : _expanded.has(qid) ? 'expanded' : 'visited';
}

function _togglePin(qid) {
  _pinned.has(qid) ? _pinned.delete(qid) : _pinned.add(qid);
  setNodeState(qid, _pinned.has(qid) ? 'pinned' : 'focused');
  toast(_pinned.has(qid) ? 'Pinned — stays highlighted.' : 'Unpinned.');
}

function _onGraphCleared() {
  _expanded.clear();
  _pinned.clear();
  _neighborCursor.clear();
  resetCausalLayout();
  if (isNarrativeActive()) stopNarrative();
  hideDetail();
  clearAllSlides();
  document.querySelectorAll('.cl-pill').forEach(b => b.classList.remove('cl-pill-active'));
}

const _isQid = id => /^Q\d+$/.test(id);
/** The Wikidata id to look a node up by, if it has one. */
const _wikidataId = qid => _isQid(qid) ? qid : graph.getNode(qid)?.wikidata ?? null;

// ── Core: load entity facts only (no neighbors) ───────────────────────────────

async function focusEntity(qid, { frame = true } = {}) {
  if (_loadingCore.has(qid)) return;

  if (!graph.hasNode(qid)) {
    _loadingCore.add(qid);
    try {
      const core = await getEntityCore(qid);
      if (!core) {
        log('ERROR', `no data for ${qid}`);
        toast(`Couldn't load ${qid} from Wikidata.`, { kind: 'error' });
        return;
      }
      const position = placeNode(qid, null);
      graph.addNode(qid, { ...core, position, _state: 'visited' });
    } finally {
      _loadingCore.delete(qid);
    }
  }

  const node = graph.getNode(qid);
  if (!node) return;

  // Unfocus previous
  const prev = getCurrentQid();
  if (prev && prev !== qid) {
    setNodeState(prev, _restState(prev));
  }

  setNodeState(qid, 'focused');
  pushCrumb(qid, node.label, node.type);

  showDetail(node, graph.getEdgesFor(qid), qid => graph.getNode(qid));
  updateFnBar();

  // `frame: false` — the caller has already framed a wider set around this node
  const mesh = getNodeMesh(qid);
  if (mesh && frame) focusOn(mesh.position.toArray(), 14);

  // Auto-enrich: Wikipedia summary, thumbnail, geodata (async, non-blocking)
  enrichNode(qid).then(changed => {
    if (changed && getCurrentQid() === qid) {
      // Re-render detail with enriched data
      const fresh = graph.getNode(qid);
      if (fresh) showDetail(fresh, graph.getEdgesFor(qid), q => graph.getNode(q));
    }
  });
}

// ── Expansion: load neighbors ─────────────────────────────────────────────────

async function expandEntity(qid, { quiet = false } = {}) {
  const wikidataId = _wikidataId(qid);
  if (!wikidataId) {
    if (!quiet) toast('This node has no Wikidata entry, so there is nothing to expand.');
    return;
  }
  if (_expanded.has(qid) || _loadingNeighbors.has(qid)) return;
  _loadingNeighbors.add(qid);

  // Ensure the entity itself is loaded first
  if (!graph.hasNode(qid)) await focusEntity(qid);
  const parent = graph.getNode(qid);
  if (!parent) { _loadingNeighbors.delete(qid); return; }

  log('VIEWER', `expanding ${qid}`);
  try {
    const neighbors = await getEntityNeighbors(wikidataId);
    if (!neighbors.length && !quiet) toast('No Wikidata neighbours found.');
    for (const n of neighbors) {
      const nType = resolveEntityType([n.instanceofQid]);
      if (!graph.hasNode(n.qid)) {
        const nPos = placeNode(n.qid, qid);
        graph.addNode(n.qid, {
          qid: n.qid, label: n.label, type: nType,
          image: n.image, description: '', position: nPos,
          instanceofLabel: '', instanceofQids: [n.instanceofQid],
          _state: 'unvisited',
        });
      }
      graph.addEdge(qid, n.qid, n.pid, n.relLabel);
    }
    _expanded.add(qid);
    setNodeState(qid, 'expanded');
    runForceRelax(120);

    // Refresh detail panel if this node is focused
    if (getCurrentQid() === qid) {
      const node = graph.getNode(qid);
      showDetail(node, graph.getEdgesFor(qid), q => graph.getNode(q));
    }
  } finally {
    _loadingNeighbors.delete(qid);
  }
}

// Convenience: focus + expand (for seed / programmatic use)
async function loadEntity(qid) {
  await focusEntity(qid);
  await expandEntity(qid);
}

// ── Interactions ──────────────────────────────────────────────────────────────

onNodeClick(qid    => { clearDim(); focusEntity(qid); });
onNodeDblClick(qid => expandEntity(qid));

// Detail panel events
document.addEventListener('detail:navigate', e => focusEntity(e.detail.qid));
document.addEventListener('detail:expand',   e => expandEntity(e.detail.qid));
document.addEventListener('detail:pin',      e => {
  _togglePin(e.detail.qid);
});
// The slides dim everything but their own nodes; closing them brings the whole graph back
document.addEventListener('slides:closed', () => {
  if (getCurrentQid()) return;
  clearDim();
  _frameAll();
});
document.addEventListener('kaaro:layout-settled', _frameAll);
document.addEventListener('detail:step',     e => cycleAllNodes(e.detail.dir));
document.addEventListener('detail:closed',   e => _deselect(e.detail.qid));

// Breadcrumb navigation
document.getElementById('breadcrumb')?.addEventListener('bc:navigate', e => focusEntity(e.detail.qid));

// ── Text / voice input ────────────────────────────────────────────────────────

// ── Source prefix detection ───────────────────────────────────────────────────

const SOURCE_PREFIX_RE = /^(lp|yt):\s*(.+)$/i;
const REDDIT_PREFIX_RE = /^r\/\w+\s+.+$/i;

inputBus.addEventListener('intent', async e => {
  const text = e.detail.text;
  document.body.classList.remove('is-empty');
  document.getElementById('zero-state')?.classList.add('zs-out');
  // Leave the search box, so shortcuts act on the graph that is about to appear
  getRenderer()?.domElement.focus({ preventScroll: true });

  // 1. Source prefix commands — deterministic, no fallback needed
  const srcMatch = text.match(SOURCE_PREFIX_RE);
  if (srcMatch) {
    const prefix = srcMatch[1].toLowerCase();
    const query  = srcMatch[2].trim();
    const srcName = prefix === 'lp' ? 'liquipedia' : prefix === 'yt' ? 'youtube' : null;
    if (srcName) {
      const result = await sourceManager.searchSource(srcName, query);
      loadSourceResults(result);
      return;
    }
  }
  if (REDDIT_PREFIX_RE.test(text)) {
    const result = await sourceManager.searchSource('reddit', text);
    loadSourceResults(result);
    return;
  }

  // 2. Deterministic: Wikidata entity resolution (QID, wd:QID, or label match)
  //    Only the best match is loaded: the others are usually unrelated homonyms.
  showLoader(text, 'searching…', 10);
  const [match] = await resolve(text);
  if (match) {
    log('SYSTEM', `[intent] Wikidata match: ${match}`);
    await loadEntity(match);
    hideLoader();
    if (!graph.hasNode(match)) { if (!graph.nodes.size) _returnToStart(text); return; }
    if (!_isQid(text.replace(/^wd:/i, '').toUpperCase())) {
      toast(`Showing “${graph.getNode(match).label}” from Wikidata.`, {
        action: { label: 'Generate a brief instead', run: () => runExploration(text) },
      });
    }
    return;
  }

  // 3. Fallback: no deterministic match — hand off to LLM exploration pipeline
  log('SYSTEM', `no wikidata match for "${text}" — launching exploration`);
  runExploration(text);
});

document.addEventListener('kaaro:explore-failed', e => {
  const { seed, code, message } = e.detail ?? {};
  if (!graph.nodes.size) _returnToStart(seed);
  if (code === 'NO_LLM') {
    toast('Nothing on Wikidata for that. Connect a model to generate a brief about it.', {
      kind: 'error', action: { label: 'Connect a model', run: () => toggleSettings(true) },
    });
  } else {
    toast(`Couldn't generate a brief: ${message}`, { kind: 'error', ms: 10000 });
  }
});

// ── Load source results into graph ────────────────────────────────────────────

function loadSourceResults({ nodes = [], edges = [] }) {
  if (!nodes.length) {
    log('SYSTEM', 'source returned no results');
    toast('That source returned no results.');
    if (!graph.nodes.size) _returnToStart();
    return;
  }

  for (const n of nodes) {
    if (graph.hasNode(n.id)) continue;
    const pos = placeNode(n.id, null);
    graph.addNode(n.id, {
      qid:             n.id,
      label:           n.label,
      type:            n.type ?? 'default',
      description:     n.description ?? '',
      image:           n.image ?? null,
      instanceofLabel: n.instanceofLabel ?? n.type ?? '',
      instanceofQids:  n.instanceofQids ?? [],
      _source:         n._source ?? 'external',
      _sourceIcon:     n._sourceIcon ?? '◆',
      _meta:           n._meta ?? null,
      url:             n.url ?? null,
      position:        pos,
    });
  }

  for (const e of edges) {
    if (!graph.hasNode(e.from) || !graph.hasNode(e.to)) continue;
    graph.addEdge(e.from, e.to, e.rel ?? 'default', e.label ?? e.rel ?? '');
  }

  runForceRelax(120);
  log('SYSTEM', `loaded ${nodes.length} nodes, ${edges.length} edges from source`);

  // Focus the first node
  if (nodes.length > 0 && graph.hasNode(nodes[0].id)) {
    focusEntity(nodes[0].id);
  }
}

// Text input surface lives in the hovering Explore UI (canvas/explore-ui.mjs),
// which pushes into inputBus directly. The legacy bottom-bar #main-input has
// been removed — the action bar now holds only chrome (source toggles, F-keys).

const voiceBtn = document.getElementById('voice-btn');
if (voiceBtn) {
  voiceBtn.addEventListener('click', () => {
    if (inputBus.voiceActive) {
      inputBus.stopVoice();
      voiceBtn.classList.remove('active');
      voiceBtn.title = 'Start voice';
    } else {
      if (inputBus.startVoice()) {
        voiceBtn.classList.add('active');
        voiceBtn.title = 'Stop voice';
        toast('Listening… press F1 to stop.');
      } else {
        toast('Voice input isn’t supported in this browser.', { kind: 'error' });
      }
    }
  });
}

// ── Console API ───────────────────────────────────────────────────────────────

// ── Library ───────────────────────────────────────────────────────────────────

/** Open a library brief by id: the one path used by links, the drawer and suggestions. */
async function openLibraryDoc(id) {
  const entry = LIBRARY.find(d => d.id === id);
  if (!entry) {
    log('SYSTEM', `unknown lib id "${id}"`);
    toast(`There is no library brief called “${id}”.`, { kind: 'error' });
    return false;
  }
  const meta = await loadLocalDoc(entry.path);
  if (!meta) {
    toast(`Couldn't load “${entry.title}”.`, { kind: 'error' });
    if (!graph.nodes.size) _returnToStart();
    return false;
  }
  // An earlier AI-generated brief no longer describes what is on screen
  setActiveBrief(null);
  setActivePatches(null);
  setLastLoadedDocId(meta.id);
  setCurrentDocMeta(meta);
  runForceRelax(160, { instant: true });
  toggleLibrary(false);
  showBrief(meta);
  _renderClusterPills(meta);
  _updateStatsStrip(meta);
  if (meta.tour?.length) loadTour(meta.tour);
  updateFnBar();
  const url = new URL(location.href);
  url.searchParams.set('lib', meta.id);
  history.replaceState(null, '', url);
  getRenderer()?.domElement.focus({ preventScroll: true });
  log('SYSTEM', `loaded: ${meta.title}`);
  return true;
}

function _renderLibrary(tagFilter = null) {
  const wrap   = document.getElementById('library-wrap');
  const drawer = document.getElementById('library-drawer');
  if (!drawer) return;

  // Collect all tags across all loaded docs (IA-02)
  const allTags = new Set();
  for (const doc of LIBRARY) {
    const meta = getDocMeta(doc.id);
    if (meta?.tags) meta.tags.forEach(t => allTags.add(t));
  }
  const tagBar = allTags.size
    ? `<div class="lib-tag-bar">
        <button class="lib-tag${!tagFilter ? ' lib-tag-active' : ''}" data-tag="">ALL</button>
        ${[...allTags].sort().map(t =>
          `<button class="lib-tag${tagFilter === t ? ' lib-tag-active' : ''}" data-tag="${_esc(t)}">${_esc(t)}</button>`
        ).join('')}
      </div>`
    : '';

  // Filter docs by tag
  const visible = LIBRARY.filter(doc => {
    if (!tagFilter) return true;
    const meta = getDocMeta(doc.id);
    return meta?.tags?.includes(tagFilter);
  });

  // Build doc list with counts from loaded docs (C-14)
  const items = visible.map(doc => {
    const meta  = getDocMeta(doc.id);
    const nc    = meta?.nodes?.length ?? '—';
    const ec    = meta ? Object.values(meta.analytics?.relTypeDist ?? {}).reduce((a, b) => a + b, 0) : '—';
    const bc    = meta?.story?.length ?? '—';
    const spine = meta?.report_card?.spine?.map(id => meta.nodeLookup?.[id]?.label ?? id).join(', ') ?? '';
    const tags  = (meta?.tags ?? doc.tags ?? []).map(t =>
      `<span class="lib-item-tag">${_esc(t)}</span>`
    ).join('');
    return `
    <div class="lib-item" data-path="${_esc(doc.path)}">
      <div class="lib-meta" role="button" tabindex="0" title="Open this brief">
        <span class="lib-title">${_esc(doc.title)}</span>
        <div class="lib-meta-row">
          <span class="lib-domain">${_esc(doc.domain)}</span>
          <span class="lib-year">${_esc(doc.year)}</span>
          ${nc !== '—' ? `<span class="lib-counts">${nc}N · ${ec}E · ${bc}B</span>` : ''}
        </div>
        ${spine ? `<div class="lib-spine">⬡ ${_esc(spine)}</div>` : ''}
        ${tags ? `<div class="lib-item-tags">${tags}</div>` : ''}
      </div>
      <button class="lib-preview-btn" title="Preview" aria-label="Preview ${_esc(doc.title)}">▾</button>
      <button class="lib-link-btn" title="Copy link" aria-label="Copy link to ${_esc(doc.title)}" data-id="${_esc(doc.id)}">🔗</button>
    </div>`;
  }).join('');

  // Build header area (tag bar goes in library-header if it exists)
  let headerEl = wrap?.querySelector('.lib-tag-bar-wrap');
  if (!headerEl && wrap && allTags.size) {
    headerEl = document.createElement('div');
    headerEl.className = 'lib-tag-bar-wrap';
    const header = wrap.querySelector('.library-header');
    if (header) header.insertAdjacentElement('afterend', headerEl);
  }
  if (headerEl) {
    headerEl.innerHTML = tagBar;
    headerEl.querySelectorAll('.lib-tag').forEach(btn => {
      btn.addEventListener('click', () => _renderLibrary(btn.dataset.tag || null));
    });
  }

  drawer.innerHTML = items || '<p class="sd-empty">No documents match this tag.</p>';

  drawer.querySelectorAll('.lib-item').forEach(item => {
    const path = item.dataset.path;

    // Row = open; the arrow previews
    const id   = item.querySelector('.lib-link-btn').dataset.id;
    const open = item.querySelector('.lib-meta');
    open.addEventListener('click', () => openLibraryDoc(id));
    open.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLibraryDoc(id); }
    });

    // Copy deeplink button
    item.querySelector('.lib-link-btn')?.addEventListener('click', e => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const url = `${location.origin}${location.pathname}?lib=${encodeURIComponent(id)}`;
      navigator.clipboard.writeText(url).then(() => {
        const orig = btn.textContent;
        btn.textContent = '✓';
        setTimeout(() => { btn.textContent = orig; }, 1500);
      });
    });

    // Preview toggle — fetches doc summary, shows inline
    item.querySelector('.lib-preview-btn')?.addEventListener('click', async () => {
      const existing = item.querySelector('.lib-preview');
      if (existing) { existing.remove(); item.classList.remove('lib-item-expanded'); return; }

      drawer.querySelectorAll('.lib-preview').forEach(p => { p.remove(); p.closest('.lib-item')?.classList.remove('lib-item-expanded'); });
      item.classList.add('lib-item-expanded');
      const pv = document.createElement('div');
      pv.className = 'lib-preview';
      pv.innerHTML = '<span class="lib-pv-loading">LOADING…</span>';
      item.appendChild(pv);

      try {
        const res = await fetch(path);
        const doc = await res.json();
        const rc  = doc.report_card ?? {};
        const nc  = doc.nodes?.length ?? 0;
        const ec  = doc.edges?.length ?? 0;
        const bc  = doc.story?.length  ?? 0;
        const stats = (rc.key_stats ?? []).slice(0, 4).map(s => {
          const label = typeof s === 'string'
            ? (s.indexOf(': ') > 0 ? s.slice(0, s.indexOf(': ')) : '')
            : (s.label ?? '');
          const value = typeof s === 'string'
            ? (s.indexOf(': ') > 0 ? s.slice(s.indexOf(': ') + 2) : s)
            : (s.value ?? '');
          return `<div class="lib-pv-stat"><span class="lib-pv-val">${_esc(value)}</span>${label ? `<span class="lib-pv-lbl">${_esc(label)}</span>` : ''}</div>`;
        }).join('');
        const protas = (rc.protagonists ?? []).map(id => {
          const n = (doc.nodes ?? []).find(n => n.id === id);
          return `<span class="lib-pv-actor lib-pv-pro">${_esc(n?.label ?? id)}</span>`;
        }).join('');
        const antags = (rc.antagonists ?? []).map(id => {
          const n = (doc.nodes ?? []).find(n => n.id === id);
          return `<span class="lib-pv-actor lib-pv-ant">${_esc(n?.label ?? id)}</span>`;
        }).join('');

        pv.innerHTML = `
          <p class="lib-pv-summary">${_esc(rc.summary ?? '')}</p>
          ${stats ? `<div class="lib-pv-stats">${stats}</div>` : ''}
          <div class="lib-pv-counts">${nc} entities · ${ec} relations · ${bc} beats</div>
          ${protas || antags ? `<div class="lib-pv-actors">${protas}${antags}</div>` : ''}
          <button class="lib-pv-load">▶ LOAD GRAPH</button>`;

        pv.querySelector('.lib-pv-load')?.addEventListener('click', async () => {
          pv.querySelector('.lib-pv-load').textContent = 'LOADING…';
          await openLibraryDoc(id);
        });
      } catch {
        pv.innerHTML = '<span class="lib-pv-loading">LOAD FAILED</span>';
      }
    });
  });
}

let _libraryOpen = false;
function toggleLibrary(force) {
  _libraryOpen = force !== undefined ? force : !_libraryOpen;
  const wrap = document.getElementById('library-wrap');
  if (!wrap) return;
  if (_libraryOpen) { _renderLibrary(); wrap.classList.add('open'); }
  else wrap.classList.remove('open');
}

document.getElementById('library-btn')?.addEventListener('click', () => toggleLibrary());
document.getElementById('library-close')?.addEventListener('click', () => toggleLibrary(false));

// ── Cluster pills overlay (C-03 / IA-06) ──────────────────────────────────────

function _focusCluster(cl) {
  if (!cl) return;
  const nodeIds = cl.nodes ?? [];
  clearDim();
  dimAllExcept(nodeIds);
  const meshes = nodeIds.map(q => getNodeMesh(q)).filter(Boolean);
  if (meshes.length) frameNodes(meshes);
  // Scroll report panel to cluster section if report is visible
  if (isReportVisible()) scrollToCluster(cl.id);
}

function _renderClusterPills(meta) {
  const el = document.getElementById('cluster-pills');
  if (!el) return;
  const clusters = meta?.clusters ?? [];
  if (!clusters.length) { el.classList.add('hidden'); return; }

  el.innerHTML = clusters.map((cl, i) => `
    <button class="cl-pill" data-cluster-idx="${i}" title="${_esc(cl.description ?? cl.label)}"
            style="--cl-col:${_esc(cl.color ?? '#666')}">
      <span class="cl-pill-dot"></span>
      <span class="cl-pill-lbl">${_esc(cl.label)}</span>
      <span class="cl-pill-key">${i + 1}</span>
    </button>`
  ).join('');

  el.querySelectorAll('.cl-pill').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.clusterIdx, 10);
      const cl  = clusters[idx];
      if (!cl) return;
      const active = btn.classList.contains('cl-pill-active');
      el.querySelectorAll('.cl-pill').forEach(b => b.classList.remove('cl-pill-active'));
      if (active) { clearDim(); return; }
      btn.classList.add('cl-pill-active');
      _focusCluster(cl);
    });
  });

  el.classList.remove('hidden');
}

// ── Key stats strip (C-12) ────────────────────────────────────────────────────

function _updateStatsStrip(meta) {
  const el = document.getElementById('stats-strip');
  if (!el) return;
  const stats = meta?.report_card?.key_stats ?? [];
  if (!stats.length) { el.classList.add('hidden'); return; }
  el.innerHTML = `
    <span class="ss-title">${_esc(meta.title ?? meta.meta?.title ?? '')}</span>
    <span class="ss-sep">·</span>
    ${stats.slice(0, 7).map(s => {
      const label = typeof s === 'string'
        ? (s.indexOf(': ') > 0 ? s.slice(0, s.indexOf(': ')) : '')
        : (s.label ?? '');
      const value = typeof s === 'string'
        ? (s.indexOf(': ') > 0 ? s.slice(s.indexOf(': ') + 2) : s)
        : (s.value ?? '');
      return `<span class="ss-stat"><span class="ss-val">${_esc(value)}</span>${label ? `<span class="ss-lbl">${_esc(label)}</span>` : ''}</span>`;
    }).join('<span class="ss-sep">·</span>')}
  `;
  el.classList.remove('hidden');
}

// ── Sentiment / tier overlay (C-06) ───────────────────────────────────────────

let _overlayMode = null; // null | 'sentiment' | 'tier'

const OVERLAY_SENT = { positive: 0x00ff88, negative: 0xff2244, contested: 0xffaa00, neutral: 0x334433 };
const OVERLAY_TIER = { spine: 0xffffff, primary: 0xff6600, secondary: 0x667755, anchor: 0x334433 };

function _applyOverlay(mode) {
  if (_overlayMode === mode) {
    clearNodeColorOverrides();
    _overlayMode = null;
    _updateOverlayBtns();
    return;
  }
  clearNodeColorOverrides();
  _overlayMode = mode;
  const colorMap = mode === 'sentiment' ? OVERLAY_SENT : OVERLAY_TIER;
  for (const [qid] of graph.nodes) {
    const node = graph.getNode(qid);
    if (!node) continue;
    const key   = mode === 'sentiment' ? (node.sentiment ?? 'neutral') : (node.tier ?? 'primary');
    const color = colorMap[key] ?? 0x334433;
    setNodeColorOverride(qid, color);
  }
  _updateOverlayBtns();
}

function _updateOverlayBtns() {
  const sentBtn = document.getElementById('overlay-sent-btn');
  const tierBtn = document.getElementById('overlay-tier-btn');
  sentBtn?.classList.toggle('overlay-active', _overlayMode === 'sentiment');
  tierBtn?.classList.toggle('overlay-active', _overlayMode === 'tier');
  sentBtn?.setAttribute('aria-pressed', String(_overlayMode === 'sentiment'));
  tierBtn?.setAttribute('aria-pressed', String(_overlayMode === 'tier'));
}

// ── Source toggles ────────────────────────────────────────────────────────────

function _renderSourceToggles() {
  const wrap = document.getElementById('source-toggles');
  if (!wrap) return;
  const sources = sourceManager.getAll();
  wrap.innerHTML = sources.map(s => `
    <button class="src-toggle ${s.enabled ? 'src-on' : ''}" data-src="${s.name}"
            title="${_esc(s.describe())}">
      <span class="src-icon">${s.icon}</span>
      <span class="src-label">${_esc(s.displayName)}</span>
    </button>
  `).join('');

  wrap.querySelectorAll('.src-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.src;
      const src  = sourceManager.getAll().find(s => s.name === name);
      if (!src) return;
      sourceManager.toggle(name, !src.enabled);
      btn.classList.toggle('src-on', src.enabled);
    });
  });
}

window.kaaro = { load: loadEntity, focus: focusEntity, expand: expandEntity, loadDoc: loadLocalDoc, open: openLibraryDoc, graph, inputBus, sourceManager, loadSourceResults };

// ── Keyboard navigation (active when entity is focused) ───────────────────────

const _neighborCursor = new Map(); // qid → current neighbor index

async function refetchEntity(qid) {
  // Refetching removes the node first — a library node could never come back
  if (!_isQid(qid)) { toast('Only nodes loaded from Wikidata can be refetched.'); return; }
  const pos = getPosition(qid);
  removeNodeMesh(qid);
  clearEdgesFor(qid);
  graph.removeNode(qid);
  _expanded.delete(qid);
  if (pos) setPosition(qid, pos);
  log('SYSTEM', `refetching ${qid}`);
  await loadEntity(qid);
}

async function enrichEntity(qid) {
  const neighbors = graph.getNeighborQids(qid).filter(q => !_expanded.has(q) && _wikidataId(q));
  if (!neighbors.length) { toast('None of its neighbours can be expanded from Wikidata.'); return; }
  const batch = neighbors.slice(0, 4); // expand up to 4 unvisited neighbors
  log('SYSTEM', `enriching ${qid} — expanding ${batch.length} neighbors`);
  for (const nQid of batch) await expandEntity(nQid, { quiet: true });
}

function frameNeighbors(qid) {
  const qids   = [qid, ...graph.getNeighborQids(qid)];
  const meshes = qids.map(q => getNodeMesh(q)).filter(Boolean);
  frameNodes(meshes);
}

function focusNeighbor(qid, dir = 1) {
  const neighbors = graph.getNeighborQids(qid);
  if (!neighbors.length) { log('SYSTEM', 'No neighbors loaded — press E to expand'); return; }
  const cur = _neighborCursor.get(qid) ?? -1;
  const next = ((cur + dir) + neighbors.length) % neighbors.length;
  _neighborCursor.set(qid, next);
  focusEntity(neighbors[next]);
}

function cycleAllNodes(dir = 1) {
  const qids = [...graph.nodes.keys()];
  if (!qids.length) return;
  const cur  = getCurrentQid();
  const idx  = qids.indexOf(cur);
  const next = qids[((idx + dir) + qids.length) % qids.length];
  focusEntity(next);
}

// Context-aware fnkey bar
export function updateFnBar() {
  const bar = document.getElementById('fnkey-bar');
  if (!bar) return;
  const qid = getCurrentQid();
  const cam = isCameraLocked() ? '<span class="fnk fnk-active"><em>C</em> Camera locked</span>' : '';
  const hint = (key, text) => `<span class="fnk"><em>${key}</em> ${text}</span>`;
  const help = `<span class="fnk fnk-right"><em>?</em> All shortcuts</span>`;
  if (!graph.nodes.size) {
    bar.innerHTML = hint('L', 'Library') + help;
  } else if (!qid) {
    bar.innerHTML = [
      hint('Click', 'Details'), hint('Drag', 'Orbit'), hint('Tab', 'Next node'),
      isSlidesVisible() ? hint('← →', 'Slides') : hint('F9', 'Brief'),
      hint('1–6', 'Clusters'), hint('G', 'Search'), cam, help,
    ].join('');
  } else {
    bar.innerHTML = [
      hint('Tab', 'Next node'), hint('N', 'Next neighbour'), hint('F', 'Neighbourhood'),
      hint('X', 'Pin'), _wikidataId(qid) ? hint('E', 'Expand') : '',
      hint('Esc', 'Deselect'), cam, help,
    ].join('');
  }
}

/** Clear selection, isolation and colour overlays. */
function _deselect(qid = getCurrentQid()) {
  clearDim();
  clearNodeColorOverrides();
  _overlayMode = null;
  _updateOverlayBtns();
  document.querySelectorAll('.cl-pill').forEach(b => b.classList.remove('cl-pill-active'));
  hideDetail();
  if (qid) setNodeState(qid, _restState(qid));
  updateFnBar();
}

/** Close the topmost open drawer, if any. */
function _closeDrawer() {
  if (!document.getElementById('more-menu')?.hidden) {
    _toggleMore(false);
    document.getElementById('more-btn')?.focus();
    return true;
  }
  if (_libraryOpen) { toggleLibrary(false); return true; }
  if (document.getElementById('sessions-wrap')?.classList.contains('open')) { toggleSessionsDrawer(false); return true; }
  if (document.getElementById('settings-wrap')?.classList.contains('open')) { toggleSettings(false); return true; }
  return false;
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !document.getElementById('help-dialog')?.open && _closeDrawer()) { e.preventDefault(); return; }
  if (e.target.closest?.('input, textarea, select, dialog')) return;
  // Leave browser shortcuts alone (Ctrl+C, Ctrl+R, Cmd+L…)
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // Global keybindings (always active)
  switch (e.key) {
    case 'F1':  e.preventDefault(); voiceBtn?.click();          return;
    case 'F2':  e.preventDefault(); document.getElementById('save-btn')?.click(); return;
    case 'F6':  e.preventDefault(); toggleNarrative();          updateFnBar(); return;
    case 'F7':  e.preventDefault(); _toggleCausal();            return;
    case 'F8':  e.preventDefault(); toggleSessionsDrawer();     return;
    case 'F9':  e.preventDefault(); toggleReportMode();         return;
    case 'F10': e.preventDefault(); exportCanvasPNG();          return;
    case '?':   e.preventDefault(); _openHelp();                return;
    case ']':   e.preventDefault(); cycleAllNodes(1);           return;
    case '[':   e.preventDefault(); cycleAllNodes(-1);          return;
    case 's': case 'S': e.preventDefault(); _applyOverlay('sentiment'); return;
    case 't': case 'T': e.preventDefault(); _applyOverlay('tier');      return;
    case 'l': case 'L': e.preventDefault(); toggleLibrary();    return;
    case 'p': case 'P':
      e.preventDefault();
      if (e.shiftKey) { cycleStrategy(); return; }
      triggerGlobalPaint();
      return;
    case 'c': case 'C':
      e.preventDefault();
      toggleCameraLock();
      return;
  }

  // Cluster shortcuts: digits 1–6
  if (/^[1-6]$/.test(e.key)) {
    const idx = parseInt(e.key, 10) - 1;
    const cl  = getCurrentDocMeta()?.clusters?.[idx];
    if (cl) {
      e.preventDefault();
      const pill = document.querySelector(`.cl-pill[data-cluster-idx="${idx}"]`);
      const active = pill?.classList.contains('cl-pill-active');
      document.querySelectorAll('.cl-pill').forEach(b => b.classList.remove('cl-pill-active'));
      if (active) { clearDim(); return; }
      pill?.classList.add('cl-pill-active');
      _focusCluster(cl);
    }
    return;
  }

  // Narrative arrow keys
  if (isNarrativeActive()) {
    if (e.key === 'ArrowRight') { e.preventDefault(); narrativeNext(); return; }
    if (e.key === 'ArrowLeft')  { e.preventDefault(); narrativePrev(); return; }
    if (e.key === 'Escape')     { e.preventDefault(); stopNarrative(); updateFnBar(); return; }
    if (e.key === ' ')          { e.preventDefault(); toggleNarrative(); return; }
  }

  // Escape backs out one step at a time: selection/isolation → slides → leave the graph
  const qid = getCurrentQid();
  const canvasEl = getRenderer()?.domElement;
  const inGraph  = document.activeElement === document.body || document.activeElement === canvasEl;
  if (e.key === 'Escape') {
    e.preventDefault();
    if (qid || _overlayMode || document.querySelector('.cl-pill-active')) { _deselect(); return; }
    if (!isSlidesVisible()) { clearDim(); document.getElementById('explore-input')?.focus(); return; }
  }

  // Slides arrow keys — consume left/right when slides panel is open
  if (isSlidesVisible()) {
    if (e.key === 'ArrowRight') { e.preventDefault(); nextSlide(); return; }
    if (e.key === 'ArrowLeft')  { e.preventDefault(); prevSlide(); return; }
    if (e.key === 'Escape')     {
      e.preventDefault();
      hideSlides();
      document.dispatchEvent(new CustomEvent('slides:closed'));
      return;
    }
  }

  // Tab walks the nodes while the graph has focus; on any control it moves focus as usual
  if (e.key === 'Tab') {
    if (!inGraph || !graph.nodes.size) return;
    e.preventDefault();
    canvasEl?.focus({ preventScroll: true });
    cycleAllNodes(e.shiftKey ? -1 : 1);
    return;
  }

  // Arrow left = breadcrumb back (always)
  if (e.key === 'ArrowLeft') {
    const crumbs = getCrumbs();
    if (crumbs.length > 1) focusEntity(crumbs[crumbs.length - 2].qid);
    return;
  }

  if (!qid) return;

  switch (e.key) {
    case 'e': case 'E': e.preventDefault(); expandEntity(qid);          break;
    case 'i': case 'I': e.preventDefault(); enrichEntity(qid);          break;
    case 'n': case 'N': e.preventDefault(); focusNeighbor(qid, e.shiftKey ? -1 : 1); break;
    case 'f': case 'F':
      e.preventDefault();
      frameNeighbors(qid);
      dimAllExcept([qid, ...graph.getNeighborQids(qid)]);
      break;
    case 'r': case 'R': e.preventDefault(); refetchEntity(qid);         break;
    case 'x': case 'X': e.preventDefault(); _togglePin(qid); break;
  }
});

// Slides active-slide changed → frame the slide's node set (without closing slides)
document.addEventListener('slides:frame', e => {
  const { nodeIds, focus } = e.detail ?? {};
  clearDim();
  if (!nodeIds?.length) return;
  dimAllExcept(nodeIds);
  const meshes = nodeIds.map(q => getNodeMesh(q)).filter(Boolean);
  if (meshes.length) {
    frameNodes(meshes, null, focus ?? null);   // same viewing angle: only the painted scenes own a camera angle
  }
});

// Entity pill clicked inside a slide → focus the entity in canvas but keep
// slides open so narrative context stays on screen.
document.addEventListener('slides:navigate', e => {
  const { qid } = e.detail ?? {};
  if (!qid) return;
  focusEntity(qid);
});

// Cross-document navigation from detail panel (IA-01)
document.addEventListener('detail:navigate-doc', e => {
  const { docId } = e.detail ?? {};
  if (!docId) return;
  openLibraryDoc(docId);
});

// Navigate from report pills/cards → focus node in graph
document.addEventListener('report:navigate', e => {
  const { qid } = e.detail ?? {};
  if (!qid) return;
  // Switch back to graph if the node is a Wikidata entity (Q-prefixed)
  if (isReportVisible()) {
    hideReport();
    updateFnBar();
  }
  focusEntity(qid);
});

document.getElementById('report-btn')?.addEventListener('click', () => toggleReportMode());

// Frame all nodes in a cluster — dim non-members so the cluster reads clearly
document.addEventListener('report:cluster-focus', e => {
  const { nodeIds } = e.detail ?? {};
  if (!nodeIds?.length) return;
  hideReport();
  updateFnBar();
  clearDim();
  dimAllExcept(nodeIds);
  const meshes = nodeIds.map(q => getNodeMesh(q)).filter(Boolean);
  if (meshes.length) frameNodes(meshes);
  const firstLoaded = nodeIds.find(q => graph.hasNode(q));
  if (firstLoaded) focusEntity(firstLoaded, { frame: false });
});

// Focus an insight node + highlight all evidence nodes simultaneously
document.addEventListener('report:insight-focus', e => {
  const { qid, highlightSet } = e.detail ?? {};
  if (!qid) return;
  hideReport();
  updateFnBar();
  clearDim();
  const all = [qid, ...(highlightSet ?? [])].filter(Boolean);
  dimAllExcept(all);
  const meshes = all.map(q => getNodeMesh(q)).filter(Boolean);
  if (meshes.length) frameNodes(meshes);
  focusEntity(qid, { frame: false });
});

// Live enrichment patch — apply Stage 3 adapter results to graph nodes as they arrive.
// Fires while _runExploration is mid-enrichment; canvas is already populated by Stage 1.
document.addEventListener('explore:node-update', e => {
  const { nodeId, patch, deltaType } = e.detail ?? {};
  if (!nodeId || !patch) return;

  const node = graph.getNode(nodeId);
  if (!node) return;

  // Merge enriched data into the live node
  node.metrics = { ...(node.metrics ?? {}), ...patch.metrics };
  if (patch.summary && (!node.description || node.description.length < 30)) {
    node.description = patch.summary.slice(0, 400);
  }
  if (!node.image && patch.thumbnail) node.image = patch.thumbnail;
  if (patch.links?.length) node._links = [...new Set([...(node._links ?? []), ...patch.links])];
  node._enriched = true;

  // If this node is open in the detail panel, refresh it with the new data
  if (getCurrentQid() === nodeId) {
    showDetail(node, graph.getEdgesFor(nodeId), q => graph.getNode(q));
  }

  log('ENRICHER', `[canvas] node-update: ${nodeId} (${deltaType})`);
});

// Fly camera to a story beat's node set — dim all non-beat nodes
document.addEventListener('report:beat-frame', e => {
  const { nodeIds, focus } = e.detail ?? {};
  if (!nodeIds?.length) return;
  hideReport();
  updateFnBar();
  clearDim();
  dimAllExcept(nodeIds);
  const meshes = nodeIds.map(q => getNodeMesh(q)).filter(Boolean);
  if (meshes.length) frameNodes(meshes, null, focus ?? null);
  const primaryQid = nodeIds.find(q => graph.hasNode(q));
  if (primaryQid) focusEntity(primaryQid, { frame: false });
});

// ── CustomEvent bridge — extracted modules dispatch these instead of calling main.mjs directly ──

document.addEventListener('kaaro:fn-bar-update',        () => updateFnBar());
document.addEventListener('kaaro:cluster-pills-update', e  => _renderClusterPills(e.detail?.brief));
document.addEventListener('kaaro:stats-strip-update',   e  => _updateStatsStrip(e.detail?.brief));
document.addEventListener('kaaro:overlay-reset',        () => { _overlayMode = null; _updateOverlayBtns(); });
document.addEventListener('kaaro:focus-entity',         e  => { if (e.detail?.qid) focusEntity(e.detail.qid); });

// ── Seed ──────────────────────────────────────────────────────────────────────
// Auto-seed disabled — canvas starts empty. Use the explore input or press L to load from library.
// requestAnimationFrame(() => setTimeout(() => loadEntity('Q668'), 300));

function _esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Exploration pipeline ──────────────────────────────────────────────────────

/**
 * Register Gemini as the LLM provider if gemini_api_key is in localStorage.
 * Users can also call window.kaaro.registerLLM(fn) to inject a custom provider.
 */
function _tryRegisterGemini() {
  const key = localStorage.getItem('gemini_api_key');
  if (key) {
    // explore.mjs's built-in fallback covers this — just log confirmation
    log('SYSTEM', '[explore] Gemini API key found in localStorage — LLM ready');
  } else {
    log('SYSTEM', '[explore] No gemini_api_key in localStorage. Set it to enable AI exploration. window.kaaro.registerLLM(fn) for custom provider.');
  }
}

// Expose on window.kaaro for console access
Object.assign(window.kaaro, {
  explore:                runExploration,
  rethink:                runRethink,
  expand:                 runExpand,
  registerLLM,
  registerLLMDisambiguate,
  validateBrief,
  getActiveBrief,
  getPatches:             getActivePatches,
});

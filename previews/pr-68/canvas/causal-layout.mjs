/**
 * causal-layout.mjs — Layered left→right layout for domain reports.
 *
 * Arranges nodes by causal flow:
 *   [Root Causes / Concepts]  →  [Issues / Effects]  →  [Solutions / Mitigations]
 *          left                      center                    right
 *
 * Algorithm:
 *   1. Drop the edges that close a loop (layering.mjs)
 *   2. Topological layering: nodes with no incoming edges = layer 0
 *   3. Assign X by layer, Y by order within layer (spread evenly)
 *   4. Animate smoothly from current to target positions
 *
 * Toggle: F7 — switches between force-directed (default) and causal flow.
 */

import { graph }              from '../pipeline/graph.mjs';
import { updateNodePosition } from './nodes.mjs';
import { syncEdgePositions }  from './edges.mjs';
import { getPosition, setPosition, stopForceRelax } from './layout.mjs';
import { computeLayers }      from './layering.mjs';
import { log }                from '../logger.mjs';

let _isCausal  = false;
let _animRafId = null;
const _savedPositions = new Map(); // store original positions for toggle-back

export function isCausalMode() { return _isCausal; }

/** Forget the mode and saved positions — call when the graph is replaced. */
export function resetCausalLayout() {
  if (_animRafId !== null) { cancelAnimationFrame(_animRafId); _animRafId = null; }
  _isCausal = false;
  _savedPositions.clear();
}

/**
 * Toggle between force-directed and causal flow layout.
 */
export function toggleCausalLayout() {
  stopForceRelax();
  if (_isCausal) {
    _restorePositions();
    _isCausal = false;
    log('SYSTEM', 'layout: force-directed');
  } else {
    if (!_applyCausalLayout()) return;
    _isCausal = true;
    log('SYSTEM', 'layout: causal flow (L→R)');
  }
}

function _applyCausalLayout() {
  const nodeIds = [...graph.nodes.keys()];
  if (nodeIds.length < 3) {
    log('SYSTEM', 'causal layout requires ≥3 nodes');
    return false;
  }

  // Save current positions for toggle-back
  _savedPositions.clear();
  for (const id of nodeIds) {
    const pos = getPosition(id);
    if (pos) _savedPositions.set(id, [...pos]);
  }

  const layer = computeLayers(nodeIds, graph.edges.values());

  // ── Group by layer ──────────────────────────────────────────────────────
  const layers = new Map(); // layerNum → [nodeId]
  for (const [id, l] of layer) {
    if (!layers.has(l)) layers.set(l, []);
    layers.get(l).push(id);
  }

  const numLayers = Math.max(...layers.keys()) + 1;
  const LAYER_GAP = 8;   // X distance between layers
  const NODE_GAP  = 5;   // Y distance between nodes in same layer

  // ── Compute target positions ────────────────────────────────────────────
  const targets = new Map();
  for (const [l, ids] of layers) {
    const x = (l - (numLayers - 1) / 2) * LAYER_GAP;
    const totalHeight = (ids.length - 1) * NODE_GAP;
    ids.forEach((id, i) => {
      const y = (i * NODE_GAP) - totalHeight / 2;
      targets.set(id, [x, y, 0]);
    });
  }

  // ── Animate to target positions ─────────────────────────────────────────
  _animateToTargets(targets, 60);
  return true;
}

function _restorePositions() {
  if (_savedPositions.size === 0) return;
  _animateToTargets(_savedPositions, 40);
}

function _animateToTargets(targets, frames) {
  if (_animRafId !== null) cancelAnimationFrame(_animRafId);

  let remaining = frames;
  const speed = 1 / frames;

  function step() {
    if (remaining-- <= 0) {
      _animRafId = null;
      document.dispatchEvent(new CustomEvent('kaaro:layout-settled'));
      return;
    }

    for (const [id, target] of targets) {
      const current = getPosition(id);
      if (!current) continue;

      // Lerp toward target
      current[0] += (target[0] - current[0]) * speed * 4;
      current[1] += (target[1] - current[1]) * speed * 4;
      current[2] += (target[2] - current[2]) * speed * 4;

      setPosition(id, current);
      updateNodePosition(id, current);
    }
    syncEdgePositions();

    _animRafId = requestAnimationFrame(step);
  }

  _animRafId = requestAnimationFrame(step);
}

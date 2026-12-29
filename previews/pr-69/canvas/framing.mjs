/**
 * canvas/framing.mjs — pure camera-fit and label-declutter maths (no Three.js).
 */

const dot   = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const norm  = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };

const MIN_DIST = 9;
const MAX_DIST = 150;
const PAD      = 2.4;   // world units reserved around each node for rings + label
const MIN_TIGHT_DIST = 5; // a tight beat may move closer than the normal fit floor

/**
 * Story-beat camera focus. `wide` pulls back, `tight` moves in; a missing or
 * unknown value keeps the plain fit. Multiplies the fitted distance, so it
 * composes with the panel-aware fit instead of replacing it.
 */
export const FOCUS_DISTANCE_SCALE = { wide: 1.35, tight: 0.62 };

export function normalizeFocus(focus) {
  return focus === 'wide' || focus === 'tight' ? focus : null;
}

export function focusDistanceScale(focus) {
  return FOCUS_DISTANCE_SCALE[normalizeFocus(focus)] ?? 1;
}

/**
 * Place a camera that looks along -dir and keeps every point on screen.
 *
 * @param {number[][]} points
 * @param {number[]}   dir      unit-ish vector from target towards the camera
 * @param {object}     o
 * @param {number}     o.fov      vertical FOV in degrees
 * @param {number}     o.aspect
 * @param {number}    [o.visible=1]  fraction of the canvas height, from the top, not covered by a panel
 * @param {number}    [o.distance]   fixed distance (skips the fit)
 * @param {string|null} [o.focus]    story-beat focus: 'wide' | 'tight' | anything else (neutral)
 * @returns {{ position:number[], target:number[], distance:number }}
 */
export function fitCamera(points, dir, { fov, aspect, visible = 1, distance = null, focus = null }) {
  const lo = [0, 1, 2].map(i => Math.min(...points.map(p => p[i])));
  const hi = [0, 1, 2].map(i => Math.max(...points.map(p => p[i])));
  const center = lo.map((v, i) => (v + hi[i]) / 2);

  const d     = norm(dir);
  const right = Math.abs(d[1]) > 0.999 ? [1, 0, 0] : norm(cross([0, 1, 0], d));
  const up    = cross(d, right);
  const tan   = Math.tan((fov * Math.PI) / 360);

  let dist = distance;
  if (dist == null) {
    dist = MIN_DIST;
    for (const p of points) {
      const rel = p.map((v, i) => v - center[i]);
      const x = Math.abs(dot(rel, right)) + PAD;
      const y = Math.abs(dot(rel, up)) + PAD;
      const z = dot(rel, d);
      // Near points hit the top edge first; far ones sink towards the panel when it is tall
      const depth = Math.max(z, (2 * visible - 1) * z) / visible;
      dist = Math.max(dist, z + x / (tan * aspect), depth + y / (tan * visible));
    }
    dist = Math.min(dist, MAX_DIST);
    const scale = focusDistanceScale(focus);
    if (scale !== 1) {
      dist = Math.min(Math.max(dist * scale, Math.min(MIN_TIGHT_DIST, dist)), MAX_DIST);
    }
  }

  // Slide the view down so the content is centred in the uncovered part.
  const shift  = (1 - visible) * tan * dist;
  const target = center.map((v, i) => v - up[i] * shift);
  return { target, position: target.map((v, i) => v + d[i] * dist), distance: dist };
}

/**
 * Multiplier that keeps a label a readable size on screen: never a billboard
 * when the camera is close, never microscopic for the nodes that matter.
 */
export function labelScale(distance, important = false) {
  if (distance < 14) return Math.max(distance, 0.5) / 14;
  if (important && distance > 22) return Math.min(distance / 22, 3);
  return 1;
}

/**
 * Greedy overlap removal. Higher priority wins.
 * @param {{id:string,x:number,y:number,w:number,h:number,priority:number}[]} boxes  centre + size, in pixels
 * @returns {Set<string>} ids whose label should be shown
 */
export function declutter(boxes) {
  const kept = [];
  for (const b of [...boxes].sort((a, z) => z.priority - a.priority)) {
    const hit = kept.some(k =>
      Math.abs(k.x - b.x) * 2 < k.w + b.w && Math.abs(k.y - b.y) * 2 < k.h + b.h);
    if (!hit) kept.push(b);
  }
  return new Set(kept.map(b => b.id));
}

/**
 * Choose which node a click means. Relationship lines and arrowheads carry no
 * id and must not block the node behind them; a label only counts when no node
 * body was hit.
 */
export function pickQid(hits) {
  let viaLabel = null;
  for (const { object } of hits) {
    if (object.visible === false) continue;
    let o = object;
    while (o && !o.userData?.qid) o = o.parent;
    if (!o) continue;
    if (!object.isSprite) return o.userData.qid;
    viaLabel ??= o.userData.qid;
  }
  return viaLabel;
}

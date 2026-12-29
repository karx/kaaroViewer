import { describe, it, expect } from 'vitest';
import { fitCamera, labelScale, declutter, pickQid, normalizeFocus, focusDistanceScale } from './framing.mjs';

const FOV = 55, ASPECT = 1.6;
const tan = Math.tan((FOV * Math.PI) / 360);

/** Project onto a camera looking straight down -Z (dir = [0,0,1]). */
const project = (p, { position }) => {
  const depth = position[2] - p[2];
  return [(p[0] - position[0]) / (depth * tan * ASPECT), (p[1] - position[1]) / (depth * tan)];
};

describe('fitCamera', () => {
  const pts = [[-20, -3, 0], [20, 4, 5], [0, 12, -8], [3, -11, 9]];

  it('keeps every point on screen', () => {
    const cam = fitCamera(pts, [0, 0, 1], { fov: FOV, aspect: ASPECT });
    for (const p of pts) for (const v of project(p, cam)) expect(Math.abs(v)).toBeLessThan(1);
  });

  it.each([0.4, 0.5, 0.75])('keeps near and far points above a panel leaving %f of the height', visible => {
    const deep = [[0, 6, 14], [0, -6, 14], [2, 6, -14], [-2, -6, -14]];
    const cam  = fitCamera(deep, [0, 0, 1], { fov: FOV, aspect: ASPECT, visible });
    for (const p of deep) {
      const [, y] = project(p, cam);
      expect(y).toBeGreaterThan(1 - 2 * visible);
      expect(y).toBeLessThan(1);
    }
  });

  it('preserves the viewing direction', () => {
    const { position, target } = fitCamera(pts, [1, 1, 0], { fov: FOV, aspect: ASPECT, visible: 0.6 });
    const d = position.map((v, i) => v - target[i]);
    expect(d[0]).toBeCloseTo(d[1]);
    expect(d[2]).toBeCloseTo(0);
  });

  it('honours a fixed distance and survives looking straight down', () => {
    const cam = fitCamera([[0, 0, 0]], [0, 1, 0], { fov: FOV, aspect: ASPECT, distance: 14 });
    expect(cam.distance).toBe(14);
    expect(cam.position.every(Number.isFinite)).toBe(true);
  });
});

describe('labels', () => {
  it('caps the on-screen size up close and floors it for important nodes far away', () => {
    expect(labelScale(3) / 3).toBeCloseTo(labelScale(10) / 10);
    expect(labelScale(44, true)).toBe(2);
    expect(labelScale(44, false)).toBe(1);
  });

  it('drops the lower-priority label when two overlap', () => {
    const b = (id, x, priority) => ({ id, x, y: 0, w: 100, h: 20, priority });
    expect([...declutter([b('minor', 10, 1), b('major', 0, 4), b('far', 300, 1)])]).toEqual(['major', 'far']);
  });
});

describe('pickQid', () => {
  const obj = (qid, extra = {}) => ({ object: { userData: qid ? { qid } : {}, ...extra } });

  it('looks past relationship lines to the node behind', () => {
    expect(pickQid([obj(null), obj('node')])).toBe('node');
  });
  it('prefers a node body over a label in front of it, and ignores hidden parts', () => {
    expect(pickQid([obj('a', { isSprite: true }), obj('hidden', { visible: false }), obj('b')])).toBe('b');
    expect(pickQid([obj('a', { isSprite: true })])).toBe('a');
    expect(pickQid([])).toBe(null);
  });
});

describe('story beat focus', () => {
  const pts = [[-20, -3, 0], [20, 4, 5], [0, 12, -8], [3, -11, 9]];
  const fit = (focus, extra = {}) => fitCamera(pts, [0, 0, 1], { fov: FOV, aspect: ASPECT, focus, ...extra }).distance;

  it('pulls back for wide and moves in for tight', () => {
    const base = fit(null);
    expect(fit('wide')).toBeGreaterThan(base * 1.2);
    expect(fit('tight')).toBeLessThan(base * 0.8);
    expect(fit('wide')).toBeGreaterThan(fit('tight'));
  });

  it('keeps every beat node on screen for wide', () => {
    const cam = fitCamera(pts, [0, 0, 1], { fov: FOV, aspect: ASPECT, focus: 'wide' });
    for (const p of pts) for (const v of project(p, cam)) expect(Math.abs(v)).toBeLessThan(1);
  });

  it.each([0.45, 0.6])('still differs between wide and tight above a panel leaving %f of the height', visible => {
    const wide = fit('wide', { visible }), tight = fit('tight', { visible }), base = fit(null, { visible });
    expect(wide).toBeGreaterThan(base);
    expect(tight).toBeLessThan(base);
  });

  it('treats missing and unknown focus as the plain fit', () => {
    const base = fit(null);
    for (const f of [undefined, '', 'character', 'ecosystem', 'WIDE', 3]) expect(fit(f)).toBe(base);
    expect(normalizeFocus('wide')).toBe('wide');
    expect(normalizeFocus('tight')).toBe('tight');
    expect(normalizeFocus('hardware')).toBe(null);
    expect(focusDistanceScale(undefined)).toBe(1);
  });

  it('does not push a tight single-node beat closer than the tight floor', () => {
    const d = fitCamera([[0, 0, 0]], [0, 0, 1], { fov: FOV, aspect: ASPECT, focus: 'tight' }).distance;
    expect(d).toBeGreaterThanOrEqual(5);
    expect(d).toBeLessThan(fitCamera([[0, 0, 0]], [0, 0, 1], { fov: FOV, aspect: ASPECT }).distance);
  });

  it('leaves a fixed distance alone', () => {
    expect(fit('wide', { distance: 14 })).toBe(14);
  });
});

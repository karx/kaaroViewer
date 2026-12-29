import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { computeLayers } from './layering.mjs';

const e = (from, to) => ({ from, to });

describe('computeLayers', () => {
  it('puts each node after its longest chain of causes', () => {
    const l = computeLayers(['a', 'b', 'c', 'd'], [e('a', 'b'), e('b', 'c'), e('a', 'c'), e('c', 'd')]);
    expect([...l]).toEqual([['a', 0], ['b', 1], ['c', 2], ['d', 3]]);
  });

  it('terminates on a feedback loop and keeps the root on the left', () => {
    const l = computeLayers(['b', 'c', 'root'], [e('root', 'b'), e('b', 'c'), e('c', 'b')]);
    expect(l.get('root')).toBe(0);
    expect(l.get('b')).toBe(1);
    expect(l.get('c')).toBe(2);
  });

  it('handles a pure cycle, self-loops, duplicates and dangling edges', () => {
    const l = computeLayers(['a', 'b'], [e('a', 'b'), e('a', 'b'), e('b', 'a'), e('a', 'a'), e('a', 'ghost')]);
    expect(Math.max(...l.values())).toBe(1);
    expect(l.size).toBe(2);
  });

  // Ten of these froze the tab before layering was made cycle-safe.
  for (const f of readdirSync('library').filter(f => f.endsWith('.json'))) {
    it(`layers library/${f}`, () => {
      const doc = JSON.parse(readFileSync(`library/${f}`, 'utf8'));
      const ids = doc.nodes.map(n => n.id);
      const layers = computeLayers(ids, doc.edges);
      expect(layers.size).toBe(new Set(ids).size);
      expect(Math.max(...layers.values())).toBeLessThan(ids.length);
    });
  }
});

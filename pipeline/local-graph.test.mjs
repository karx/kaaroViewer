import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

vi.mock('../logger.mjs', () => ({ log: vi.fn() }));
vi.mock('../canvas/nodes.mjs', () => ({
  clearAllNodes: vi.fn(), clearNodeColorOverrides: vi.fn(), updateNodePosition: vi.fn(),
}));
vi.mock('../canvas/edges.mjs', () => ({ clearAllEdges: vi.fn(), syncEdgePositions: vi.fn() }));

const { graph } = await import('./graph.mjs');
const { loadLocalDoc, registerBrief, getDocMeta, LIBRARY } = await import('./local-graph.mjs');

describe('loadLocalDoc', () => {
  beforeEach(() => vi.stubGlobal('fetch', async path => ({ json: async () => JSON.parse(readFileSync(path, 'utf8')) })));
  afterEach(() => { vi.unstubAllGlobals(); graph.clear(); });

  it('replaces the previous brief, even when both use the same insight ids', async () => {
    await loadLocalDoc('./library/kaaro-viewer.json');
    const meta = await loadLocalDoc('./library/kaaro-sessions-platform.json');
    expect(graph.nodes.size).toBe(meta.nodes.length + meta.insights.length);
    for (const ins of meta.insights) expect(graph.getNode(ins.id).label).toBe(ins.title);
  });

  it('keeps the current graph when the next brief fails to load', async () => {
    await loadLocalDoc('./library/kaaro-viewer.json');
    const before = graph.nodes.size;
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    expect(await loadLocalDoc('./library/nope.json')).toBe(null);
    expect(graph.nodes.size).toBe(before);
  });

  it('places nodes the same way every time', async () => {
    const at = () => [...graph.nodes.values()].map(n => n.position.map(v => +v.toFixed(6)));
    await loadLocalDoc('./library/kaaro-viewer.json');
    const first = at();
    await loadLocalDoc('./library/kaaro-viewer.json');
    expect(at()).toEqual(first);
  });
});

describe('registerBrief', () => {
  it('makes a generated brief reopenable, with its title and analytics', () => {
    const flat = registerBrief({ meta: { id: 'gen', title: 'Generated' }, nodes: [{ id: 'a', label: 'A' }] });
    expect(flat.title).toBe('Generated');
    expect(flat.analytics.centrality).toEqual({ a: 0 });
    expect(getDocMeta('gen')).toBe(flat);
  });
});

describe('index.html', () => {
  it('only suggests briefs that exist in the library', () => {
    const ids = [...readFileSync('index.html', 'utf8').matchAll(/data-lib="([^"]+)"/g)].map(m => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(LIBRARY.map(d => d.id)).toContain(id);
  });

  it('does not let the closed reader cover the canvas on phones', () => {
    const css = readFileSync('style.css', 'utf8');
    expect(css).toMatch(/#report-wrap \{ display: none; position: absolute/);
    expect(css).toMatch(/#report-wrap\.rp-visible \{ display: block; \}/);
  });
});

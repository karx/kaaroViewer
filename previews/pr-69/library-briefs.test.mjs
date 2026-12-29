import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VALIDATOR = '.claude/hooks/validate-library-json.py';
const tmp = mkdtempSync(join(tmpdir(), 'kv-validator-'));

function registeredBriefs() {
  const src = readFileSync('pipeline/local-graph.mjs', 'utf8');
  const lib = src.slice(src.indexOf('export const LIBRARY'));
  return [...lib.matchAll(/path:\s*'\.\/library\/([^']+\.json)'/g)].map(m => `library/${m[1]}`);
}

function validate(file) {
  const r = spawnSync('python3', [VALIDATOR, file], { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function validateDoc(doc) {
  const file = join(tmp, `library-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(doc));
  return validate(file);
}

describe('library briefs', () => {
  const files = registeredBriefs();

  it('registers the library', () => {
    expect(files.length).toBeGreaterThanOrEqual(11);
  });

  it.each(files)('%s has no cross-reference errors (validator exit 2)', file => {
    const { code, out } = validate(file);
    expect([0, 1], out).toContain(code);
  });

  it.each(files)('%s uses only wide/tight story focus', file => {
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    for (const beat of doc.story ?? []) {
      if (beat.focus != null) expect(['wide', 'tight'], `${file} ${beat.id}`).toContain(beat.focus);
    }
  });
});

describe('validator warnings', () => {
  const base = JSON.parse(readFileSync('library/esp-ecosystem.json', 'utf8'));

  it('warns, without failing, on a focus that is neither wide nor tight', () => {
    const doc = structuredClone(base);
    doc.story[0].focus = 'ecosystem';
    const { code, out } = validateDoc(doc);
    expect(code).toBe(1);
    expect(out).toContain('focus "ecosystem" is not wide or tight');
  });

  it('warns when one relation dominates the edges', () => {
    const doc = structuredClone(base);
    doc.edges = doc.edges.map(e => ({ ...e, rel: 'enables' }));
    const { code, out } = validateDoc(doc);
    expect(code).toBe(1);
    expect(out).toContain('one relation dominates');
  });
});

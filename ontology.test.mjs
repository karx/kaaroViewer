import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolveRelType, getRelStyle, REL_TYPES } from './ontology.mjs';

describe('resolveRelType', () => {
  it('accepts relationship names from briefs and property ids from Wikidata', () => {
    expect(resolveRelType('causes')).toBe('causes');
    expect(resolveRelType('P57')).toBe('creation');
    expect(resolveRelType('nonsense')).toBe('default');
    expect(resolveRelType('constructor')).toBe('default');
  });

  it('gives every relationship the validator allows its own style', () => {
    const src  = readFileSync('.claude/hooks/validate-library-json.py', 'utf8');
    const rels = [...src.match(/VALID_RELS = \{([\s\S]*?)\n\}/)[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
    expect(rels.length).toBeGreaterThan(20);
    for (const rel of rels) expect(getRelStyle(resolveRelType(rel)), rel).toBe(REL_TYPES[rel]);
  });

  it('colours a real brief with more than one colour', () => {
    const doc = JSON.parse(readFileSync('library/kaaro-viewer.json', 'utf8'));
    const colours = new Set(doc.edges.map(e => getRelStyle(resolveRelType(e.rel)).color));
    expect(colours.size).toBeGreaterThan(5);
  });
});

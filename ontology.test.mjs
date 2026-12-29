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

import { ENTITY_TYPES } from './ontology.mjs';

function pySet(name) {
  const src = readFileSync('.claude/hooks/validate-library-json.py', 'utf8');
  const body = src.match(new RegExp(`${name} = \\{([\\s\\S]*?)\\n\\}`))[1].replace(/#[^\n]*/g, '');
  return new Set([...body.matchAll(/'(\w+)'/g)].map(m => m[1]));
}

function tableKeys(md, heading) {
  const start = md.indexOf(heading);
  const rest = md.slice(start + heading.length);
  const end = rest.search(/\n---/);
  const section = end < 0 ? rest : rest.slice(0, end);
  return new Set([...section.matchAll(/^\|\s*`(\w+)`\s*\|/gm)].map(m => m[1]));
}

const sorted = s => [...s].sort();

describe('ontology stays in lock-step', () => {
  const types = pySet('VALID_TYPES');
  const rels  = pySet('VALID_RELS');
  const sop   = readFileSync('.claude/skills/visualize/sop-reference.md', 'utf8');
  const skill = readFileSync('.claude/skills/visualize/SKILL.md', 'utf8');
  const factory = readFileSync('canvas/node-factory.mjs', 'utf8');

  it('reads the canonical sets', () => {
    expect(types.size).toBeGreaterThan(40);
    expect(rels.size).toBeGreaterThan(25);
  });

  it('ontology.mjs styles exactly the node types and relations the validator allows', () => {
    const noDefault = xs => sorted([...xs].filter(k => k !== 'default'));
    expect(noDefault(Object.keys(ENTITY_TYPES))).toEqual(noDefault(types));
    expect(noDefault(Object.keys(REL_TYPES))).toEqual(noDefault(rels));
  });

  it('sop-reference.md documents exactly those node types and relations', () => {
    const sopTypes = tableKeys(sop, '## Entity Types → Geometry');
    sopTypes.delete('type'); // table header
    const documented = tableKeys(sop, '## Rel Types');
    expect(sorted([...types].filter(t => !sopTypes.has(t)))).toEqual([]);
    expect(sorted([...sopTypes].filter(t => !types.has(t)))).toEqual([]);
    // `reveals` is listed in the validator only so it can be rejected; the SOP documents it in prose instead
    expect(sorted([...documented].filter(r => r !== 'rel'))).toEqual(sorted([...rels].filter(r => r !== 'default' && r !== 'reveals')));
  });

  it('the /visualize skill lists exactly the allowed relations', () => {
    const block = skill.match(/The canonical enum lives[\s\S]*?```\n([\s\S]*?)```/)[1];
    const listed = new Set(block.split(/[\s·]+/).filter(Boolean));
    expect(sorted(listed)).toEqual(sorted(rels));
  });

  it('every node type has an explicit geometry (civ, dlc and team intentionally use the sphere)', () => {
    const body = factory.match(/const TYPE_GEOMETRY = \{([\s\S]*?)\n\};/)[1].replace(/\/\/[^\n]*/g, '');
    const shaped = new Set([...body.matchAll(/(\w+)\s*:\s*'/g)].map(m => m[1]));
    const sphereByDesign = new Set(['civ', 'dlc', 'team']);
    expect(sorted([...types].filter(t => !shaped.has(t) && !sphereByDesign.has(t)))).toEqual([]);
  });

  it('accepts education, which the Wikidata resolver produces', () => {
    expect(rels.has('education')).toBe(true);
    expect(resolveRelType('P69')).toBe('education');
  });
});

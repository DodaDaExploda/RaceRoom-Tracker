import { describe, expect, it } from 'vitest';
import type { LookupCandidate } from '../../bot/src/lookup';
import { formatLookupMatches, resolveLookup, suggestLookup } from '../../bot/src/lookup';

const tracks: LookupCandidate[] = [
  { id: 12, label: 'Bathurst — Mountain Circuit', aliases: ['Mountain Circuit', 'Bathurst'] },
  { id: 13, label: 'Bathurst — National Circuit', aliases: ['National Circuit', 'Bathurst'] },
  { id: 20, label: 'Spa — Full Circuit', aliases: ['Full Circuit', 'Spa'] },
];

describe('resolveLookup', () => {
  it('accepts numeric IDs and exact names', () => {
    expect(resolveLookup('12', tracks).item?.label).toBe('Bathurst — Mountain Circuit');
    expect(resolveLookup('Spa', tracks).item?.id).toBe(20);
    expect(resolveLookup('national circuit', tracks).item?.id).toBe(13);
  });

  it('accepts fuzzy names', () => {
    expect(resolveLookup('Bathrst', tracks).matches.length).toBeGreaterThan(0);
    expect(resolveLookup('Spa Full', tracks).item?.id).toBe(20);
  });

  it('reports ambiguity instead of guessing', () => {
    const result = resolveLookup('Bathurst', tracks);
    expect(result.item).toBeNull();
    expect(result.matches).toHaveLength(2);
    expect(formatLookupMatches(result.matches)).toContain('Mountain Circuit');
  });

  it('returns no matches for unrelated text', () => {
    expect(resolveLookup('nurburgring', tracks).matches).toEqual([]);
  });
});

describe('suggestLookup', () => {
  it('ranks closest candidates first and limits results', () => {
    const suggestions = suggestLookup('bath', tracks, 1);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].label).toContain('Bathurst');
  });

  it('returns candidates in display order for an empty query', () => {
    expect(suggestLookup('', tracks).map((candidate) => candidate.id)).toEqual([12, 13, 20]);
  });
});

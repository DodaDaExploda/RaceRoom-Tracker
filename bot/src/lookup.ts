export interface LookupCandidate {
  id: number;
  /** Human-readable value shown in Discord. Never include internal IDs here. */
  label: string;
  aliases: string[];
}

export interface LookupResolution<T extends LookupCandidate> {
  item: T | null;
  matches: T[];
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function levenshtein(left: string, right: string): number {
  if (left === right) return 0;
  if (left.length === 0) return right.length;
  if (right.length === 0) return left.length;

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function scoreCandidate(query: string, candidate: LookupCandidate): number {
  const normalizedQuery = normalize(query);
  if (normalizedQuery.length === 0) return Number.POSITIVE_INFINITY;

  if (normalizedQuery === String(candidate.id)) return 0;

  const names = [candidate.label, ...candidate.aliases]
    .map(normalize)
    .filter((name) => name.length > 0);

  if (names.some((name) => name === normalizedQuery)) return 1;
  if (names.some((name) => name.startsWith(normalizedQuery))) return 2;
  if (names.some((name) => name.includes(normalizedQuery))) return 3;

  for (const name of names) {
    for (const token of name.split(' ')) {
      if (token === normalizedQuery) return 2;
      if (token.startsWith(normalizedQuery)) return 3;
      if (token.includes(normalizedQuery)) return 4;
    }
  }

  const tolerance = normalizedQuery.length >= 5 ? 2 : normalizedQuery.length >= 3 ? 1 : 0;
  let best = Number.POSITIVE_INFINITY;
  for (const name of names) {
    const distance = levenshtein(normalizedQuery, name);
    if (distance <= tolerance) best = Math.min(best, 5 + distance / 100);
  }
  return best;
}

/** Resolve typed text to one candidate, or return the tied candidates for an ambiguity error. */
export function resolveLookup<T extends LookupCandidate>(
  query: string,
  candidates: T[],
): LookupResolution<T> {
  const scored = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(query, candidate) }))
    .filter((entry) => Number.isFinite(entry.score));

  if (scored.length === 0) return { item: null, matches: [] };

  const bestScore = Math.min(...scored.map((entry) => entry.score));
  const matches = scored
    .filter((entry) => entry.score === bestScore)
    .map((entry) => entry.candidate);

  return matches.length === 1
    ? { item: matches[0], matches }
    : { item: null, matches };
}

/** Ranked choices for Discord autocomplete. */
export function suggestLookup<T extends LookupCandidate>(
  query: string,
  candidates: T[],
  limit = 25,
): T[] {
  if (normalize(query).length === 0) {
    return [...candidates]
      .sort((left, right) => left.label.localeCompare(right.label))
      .slice(0, limit);
  }

  const scored = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(query, candidate) }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((left, right) => {
      if (left.score !== right.score) return left.score - right.score;
      return left.candidate.label.localeCompare(right.candidate.label);
    });

  return scored.slice(0, limit).map((entry) => entry.candidate);
}

/** Short, names-only list for ambiguous-input errors. */
export function formatLookupMatches(candidates: LookupCandidate[], limit = 6): string {
  const labels = Array.from(new Set(candidates.map((candidate) => candidate.label)));
  const shown = labels.slice(0, limit).join(', ');
  return labels.length > limit ? `${shown}, …` : shown;
}

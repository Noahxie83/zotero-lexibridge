/* SPDX-License-Identifier: GPL-3.0-or-later */
export function editDistance(a, b, limit = 2) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let beforePrevious;
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; let min = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforePrevious[j - 2] + 1);
      }
      min = Math.min(min, row[j]);
    }
    if (min > limit) return limit + 1;
    beforePrevious = previous;
    previous = row;
  }
  return Math.min(previous[b.length], limit + 1);
}

function collectOneEditHits(dictionary, target, scores, cancelled) {
  const probe = variant => {
    if (cancelled()) return false;
    const candidate = dictionary.exactHeadword(variant);
    if (candidate && candidate.toLowerCase() !== target) scores.set(candidate, 1);
    return true;
  };
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  for (let at = 0; at <= target.length; at++) {
    const before = target.slice(0, at), after = target.slice(at + 1), suffix = target.slice(at);
    const previous = target[at - 1], current = target[at], next = target[at + 1];
    if (current) {
      if (current !== previous && !probe(before + after)) return false;
      if (next && current !== next && !probe(before + next + current + target.slice(at + 2))) return false;
    }
    for (let index = 0; index < alphabet.length; index++) {
      const letter = alphabet[index], prefix = before + letter;
      if (current && current !== letter && !probe(prefix + after)) return false;
      if (letter !== previous && !probe(prefix + suffix)) return false;
    }
  }
  return true;
}

export async function spellingSuggestions(dictionary, word, { cancelled = () => false, yieldControl, limit = 5 } = {}) {
  if (!/^[a-z]{3,40}$/i.test(word) || limit <= 0 || cancelled()) return [];
  const target = word.toLowerCase(), scores = new Map();
  const scan = async words => {
    const candidates = [...new Set(words)];
    for (let i = 0; i < candidates.length; i++) {
      if (cancelled()) return;
      const candidate = candidates[i];
      if (!scores.has(candidate)) {
        const score = editDistance(target, candidate.toLowerCase());
        if (score > 0 && score <= 2) scores.set(candidate, score);
      }
      if (yieldControl && i % 256 === 0) await yieldControl();
    }
  };
  if (dictionary._lazy && typeof dictionary.browseWordsAsync === 'function') {
    const browse = async prefix => (await dictionary.browseWordsAsync(prefix, 0, 2000, { maxBlocks: 16 })).words;
    await scan(await browse(target.slice(0, 2)));
    if (!cancelled() && scores.size < limit) await scan(await browse(target[0]));
  } else {
    if (typeof dictionary.exactHeadword === 'function' && !collectOneEditHits(dictionary, target, scores, cancelled)) return [];
    if (cancelled()) return [];
    if (scores.size < limit) {
      const nearby = dictionary.browseWords(target[0], 0, 8000).words;
      await scan([...nearby, ...dictionary.browseWords('', 0, 2000).words]);
    }
  }
  if (cancelled()) return [];
  return [...scores].sort(([a, aScore], [b, bScore]) => aScore - bScore || a.localeCompare(b))
    .slice(0, limit).map(([candidate]) => candidate);
}

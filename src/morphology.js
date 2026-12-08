/* SPDX-License-Identifier: GPL-3.0-or-later */
const irregular = {
  am: ['be'], is: ['be'], are: ['be'], was: ['be'], were: ['be'], been: ['be'], being: ['be'],
  went: ['go'], gone: ['go'], did: ['do'], done: ['do'], had: ['have'], has: ['have'],
  made: ['make'], took: ['take'], taken: ['take'], came: ['come'], seen: ['see'], saw: ['see'],
  found: ['find'], thought: ['think'], bought: ['buy'], brought: ['bring'], wrote: ['write'], written: ['write'],
  knew: ['know'], known: ['know'], gave: ['give'], given: ['give'], got: ['get'], gotten: ['get'],
  ran: ['run'], said: ['say'], told: ['tell'], felt: ['feel'], kept: ['keep'], left: ['leave'],
  better: ['good', 'well'], best: ['good', 'well'], worse: ['bad'], worst: ['bad'],
  children: ['child'], men: ['man'], women: ['woman'], mice: ['mouse'], feet: ['foot'], teeth: ['tooth'],
  analyses: ['analysis'], axes: ['axis', 'axe'], indices: ['index'], matrices: ['matrix'], criteria: ['criterion'],
  phenomena: ['phenomenon'], data: ['datum'], people: ['person'],
  hypotheses: ['hypothesis'], theses: ['thesis'], syntheses: ['synthesis'], parentheses: ['parenthesis'],
  bases: ['basis', 'base'], crises: ['crisis'], diagnoses: ['diagnosis'], foci: ['focus'], radii: ['radius'],
  stimuli: ['stimulus'], nuclei: ['nucleus'], loci: ['locus'], formulae: ['formula'], appendices: ['appendix'],
  vertices: ['vertex'], vortices: ['vortex'], spectra: ['spectrum'], strata: ['stratum'], bacteria: ['bacterium'],
  media: ['medium'], errata: ['erratum'], addenda: ['addendum'], corrigenda: ['corrigendum'], alumni: ['alumnus'],
  fungi: ['fungus'], larvae: ['larva'], vertebrae: ['vertebra'],
  held: ['hold'], led: ['lead'], fed: ['feed'], met: ['meet'], meant: ['mean'], built: ['build'],
  spent: ['spend'], sent: ['send'], lent: ['lend'], bent: ['bend'], dealt: ['deal'],
  drawn: ['draw'], drew: ['draw'], grown: ['grow'], grew: ['grow'], shown: ['show'], thrown: ['throw'], threw: ['throw'],
  driven: ['drive'], drove: ['drive'], chosen: ['choose'], chose: ['choose'], broken: ['break'], broke: ['break'],
  spoken: ['speak'], spoke: ['speak'], frozen: ['freeze'], froze: ['freeze'], proven: ['prove'],
  arisen: ['arise'], arose: ['arise'], risen: ['rise'], rose: ['rise'], fallen: ['fall'], fell: ['fall'],
  borne: ['bear'], bore: ['bear'], bound: ['bind'], ground: ['grind'], wound: ['wind'], struck: ['strike'], stuck: ['stick'],
  spun: ['spin'], sought: ['seek'], taught: ['teach'], caught: ['catch'], fought: ['fight'],
  understood: ['understand'], stood: ['stand'], lost: ['lose'], paid: ['pay'], laid: ['lay'], lain: ['lie'], sat: ['sit'],
  undergone: ['undergo'], underwent: ['undergo'], withstood: ['withstand'], overcame: ['overcome'],
};
const doubledConsonant = /([b-df-hj-np-tv-z])\1$/;

function simpleWordForms(word) {
  const forms = Object.hasOwn(irregular, word) ? [...irregular[word]] : [];
  const add = candidate => { if (candidate.length >= 2 && candidate !== word && !forms.includes(candidate)) forms.push(candidate); };
  if (/ies$/.test(word)) add(word.slice(0, -3) + 'y');
  if (/ied$/.test(word)) add(word.slice(0, -3) + 'y');
  if (/ves$/.test(word)) { add(word.slice(0, -3) + 'f'); add(word.slice(0, -3) + 'fe'); }
  if (/(?:ches|shes|xes|zes|sses|oes)$/.test(word)) add(word.slice(0, -2));
  if (word.endsWith('s') && !/(ss|us|is)$/.test(word)) add(word.slice(0, -1));
  for (const suffix of ['ing', 'ed']) {
    if (word.length <= suffix.length + 2 || !word.endsWith(suffix)) continue;
    const base = word.slice(0, -suffix.length);
    if (base.endsWith('ck') || doubledConsonant.test(base)) add(base.slice(0, -1));
    if (base.endsWith('y') && suffix === 'ing') add(base.slice(0, -1) + 'ie');
    add(base); add(base + 'e');
  }
  for (const suffix of ['er', 'est']) {
    if (word.length <= suffix.length + 2 || !word.endsWith(suffix)) continue;
    const base = word.slice(0, -suffix.length);
    if (base.endsWith('i')) add(base.slice(0, -1) + 'y');
    if (doubledConsonant.test(base)) add(base.slice(0, -1));
    add(base); add(base + 'e');
  }
  if (word.length > 4 && word.endsWith('ly')) {
    if (word.endsWith('ily')) add(word.slice(0, -3) + 'y');
    // The general -ly rule also recovers -al from -ally.
    add(word.slice(0, -2));
  }
  return forms;
}

export function wordForms(value) {
  const input = String(value).toLowerCase();
  const word = input.replace(/['’]s$/, '');
  const compound = /^([a-z]{2,30}-)([a-z]{2,30})$/.exec(word);
  if (!compound && !/^[a-z]{2,64}$/.test(word)) return [];
  const forms = input === word ? [] : [word];
  if (compound) forms.push(...simpleWordForms(compound[2]).map(form => compound[1] + form));
  else forms.push(...simpleWordForms(word));
  return forms.slice(0, 8);
}

export async function lookupWithForms(dictionary, query, { forms = true, cancelled = () => false, yieldControl } = {}) {
  const results = new Map(), attempts = [], errors = [];
  const options = { cancelled, yieldControl };
  const lookup = async (candidate, kind) => {
    if (cancelled()) return;
    try {
      const found = await dictionary.lookup(candidate, options);
      if (cancelled()) return;
      attempts.push({ word: candidate, kind, found: found.length > 0 });
      for (const entry of found) {
        const key = entry.headword + '\0' + entry.html;
        const previous = results.get(key);
        if (previous) { if (!previous.matches.includes(candidate)) previous.matches.push(candidate); }
        else results.set(key, { ...entry, matches: [candidate], kind });
      }
    } catch (error) {
      if (!cancelled()) errors.push(candidate + '：' + String(error.message || error));
    }
  };
  for (const candidate of query.candidates) await lookup(candidate, 'original');
  // Exact dictionary hits always win, including aliases and real compounds.
  if (!results.size && forms && query.source !== 'entry' && !cancelled()) {
    const alternatives = [...new Set(query.candidates.flatMap(wordForms))].filter(word => !query.candidates.includes(word)).slice(0, 8);
    for (const candidate of alternatives) await lookup(candidate, 'form');
  }
  return { results: [...results.values()], attempts, errors };
}

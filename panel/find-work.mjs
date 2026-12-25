// Which records a piece of work looks like. Oner Cloud ranks the team's the same way.

// Words any two texts share; shorter ones carry no topic at all.
const common = new Set(('the and for with when not from that this into are can does has its one only after before ' +
  'для при что как или это без после когда чтобы если они его она был уже нет все').split(' '));

// The words of a text; an id such as ON-30 stays one word.
const wordsOf = text => (text.toLowerCase().match(/[\p{L}\p{N}]+(?:-\d+)?/gu) ?? []).filter(word => word.length > 2 && !common.has(word));

// The start two forms of a word share, such as "reaction" and "reactions" or "задача" and "задачу".
const stem = word => /\d/.test(word) || word.length < 5 ? word : word.slice(0, Math.max(4, Math.ceil(word.length * 0.7)));

// The candidates that share the most telling words with the text, the best first. A word few
// candidates have says more than one they all have, and a title says more than a description.
export function bestMatches(text, candidates, limit) {
  const asked = [...new Set(wordsOf(text).map(stem))];
  const has = (words, start) => words.some(word => word.startsWith(start));
  const read = candidates.map(candidate => {
    const title = wordsOf(`${candidate.id} ${candidate.title}`), body = wordsOf(candidate.description ?? '');
    return { candidate, title: new Set(asked.filter(start => has(title, start))), body: new Set(asked.filter(start => has(body, start))) };
  });
  const weight = new Map(asked.map(start => [start,
    Math.log(1 + candidates.length / (1 + read.filter(({ title, body }) => title.has(start) || body.has(start)).length))]));
  const scored = read.filter(({ title, body }) => title.size || body.size > 1).map(({ candidate, title, body }) => ({ candidate,
    score: asked.reduce((sum, start) => sum + weight.get(start) * (title.has(start) ? 3 : body.has(start) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score);
  // Far behind the best one, the shared words are chance.
  const least = (scored[0]?.score ?? 0) / 3;
  return scored.filter(({ score }) => score >= least).slice(0, limit).map(({ candidate }) => candidate);
}

/**
 * How alike two texts are, by the words they share: code only, the same on
 * Neo4j and LadybugDB (plans/synthesis.md §4 in stakwork/strut). It FINDS
 * candidates and never decides: a model reads the Canvas Upkeep page and
 * says whether two cards are one, or whether a job built part of a feature.
 *
 * A text's words: lower case, split on anything that is not a letter or a
 * digit, words shorter than three letters and common words dropped, a plural
 * `s` taken off. The score is the Dice coefficient of the two sets,
 * 2·|shared| / (|a| + |b|): 1 for the same words, 0 for none shared. Graph
 * search's ranking by meaning would also catch a paraphrase, but a card
 * written a second ago has no vector yet.
 */

/** Over this, two texts are worth a model's look. */
export const SIMILAR = 0.5;

const COMMON = new Set(
  (
    "the and for are but not you all any can had her was one our out has have him his how its may new now see two way who did get let put say she too use " +
    "this that with from they them then than there their what when where which while will would could should into onto upon about above after again also " +
    "been before being below between both does doing down during each few more most much must other over own same some such only very just your yours " +
    "these those under until why whom here able like make made want wants need needs every per via without within across among through"
  ).split(" "),
);

/** The words of a text that count. */
export function words(text: unknown): Set<string> {
  const out = new Set<string>();
  for (const raw of String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || COMMON.has(raw)) continue;
    out.add(raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return out;
}

/** How many words two texts share, from 0 (none) to 1 (the same words). */
export function similarity(a: unknown, b: unknown): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const w of A) if (B.has(w)) shared++;
  return (2 * shared) / (A.size + B.size);
}

/** A score as it is shown: two decimals. */
export const scoreOf = (n: number): number => Math.round(n * 100) / 100;

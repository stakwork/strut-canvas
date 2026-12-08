import { z, defineStep } from "strut";
import { getNodes } from "./_canvas.js";
import { SIMILAR } from "./_similar.js";
import { tidyCandidates, tidyCards } from "./_upkeep.js";

const WHO = "stadeum/canvas/tidy-candidates";

export default defineStep({
  type: "stadeum/canvas/tidy-candidates",
  description:
    "Tidy's first step for ONE card, code only (upkeep-scope does it for every card of a pass): the card (initiative, story, requirement, milestone or feature) against the OLDER live cards of its type in its initiative " +
    "(an initiative against the other initiatives), by the words they share. Output { stop, reason, card, candidates: [{ ref_id, text, by, score }] (the top 5 over the threshold), cards (the candidates as data for the judge) }. " +
    "stop: nothing for a model to judge — not a tidied type, gone or removed, a person's card, or nothing close.",
  effect: "read",
  input: z.object({ ref_id: z.string(), threshold: z.number().min(0).max(1).default(SIMILAR) }),
  output: z.any(),
  async run(cfg, ctx) {
    const n = (await getNodes(ctx, [cfg.ref_id], WHO)).get(cfg.ref_id);
    const found = await tidyCandidates(ctx, n, cfg.ref_id, { threshold: cfg.threshold, who: WHO });
    return { ...found, cards: found.stop || !found.card ? "" : tidyCards([{ card: found.card, candidates: found.candidates }]) };
  },
});

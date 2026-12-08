import { z, defineStep } from "strut";
import { applyTidy } from "./_upkeep.js";

const WHO = "stadeum/canvas/tidy-apply";

const verdict = z.object({ ref_id: z.string(), same: z.boolean(), why: z.string().default("") });
const candidate = z.object({ ref_id: z.string(), text: z.string().optional(), score: z.number().optional() }).passthrough();
const card = z.object({ ref_id: z.string(), type: z.string().optional(), text: z.string().optional() }).passthrough();

export default defineStep({
  type: "stadeum/canvas/tidy-apply",
  description:
    "Tidy's last step, code only: of a new card and the older cards a model judged the same, removes the NEWER card — the new one — with the canvas's own removal " +
    "(Restore puts it back; removed_reason names the card kept), and only when a model wrote it and nothing links to it but its parent. " +
    "A verdict about a card that was not a candidate is ignored. Anything else is left as it is, and the output says why. " +
    "One card: { card, candidates, verdicts } → { removed, kept, left: [{ ref_id, reason }], text }. A pass: { groups: [{ card, candidates }] (upkeep-scope's), pairs: [{ card, ref_id, same, why }] (the judge's) } → " +
    "{ removed: [...], left: [...], merged, text }.",
  effect: "write",
  input: z.object({
    card: card.optional(),
    candidates: z.array(candidate).default([]),
    verdicts: z.array(verdict).default([]),
    groups: z.array(z.object({ card, candidates: z.array(candidate).default([]) }).passthrough()).optional(),
    pairs: z.array(verdict.extend({ card: z.string() })).default([]),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    if (!cfg.groups) {
      if (!cfg.card) throw new Error(`${WHO}: give a card (with its candidates and verdicts), or a pass's groups and pairs`);
      const done = await applyTidy(ctx, cfg.card, cfg.candidates, cfg.verdicts, WHO);
      return { removed: done.removed, kept: done.kept, left: done.left, verdicts: cfg.verdicts, text: done.text };
    }
    const removed: unknown[] = [];
    const left: Array<{ ref_id: string; reason: string }> = [];
    const lines: string[] = [];
    for (const g of cfg.groups) {
      const verdicts = cfg.pairs.filter((p) => p.card === g.card.ref_id);
      const done = await applyTidy(ctx, g.card, g.candidates, verdicts, WHO);
      if (done.removed) {
        removed.push({ ...done.removed, kept: done.kept });
        lines.push(done.text);
      } else if (done.left.length) {
        left.push(...done.left);
        lines.push(done.text);
      }
    }
    return { removed, left, merged: removed.length, text: [`tidy: ${removed.length} card(s) merged into the card they repeat.`, ...lines].join("\n") };
  },
});

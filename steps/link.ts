import { z, defineStep } from "strut";
import { PLAN_TYPES, call, getNode, live } from "./_canvas.js";

const WHO = "stadeum/canvas/link";

/**
 * A person links work to a card from the app's page, or unlinks it: strut's own link (about/link, about/unlink),
 * kept on the chat or the job. Called by the page, so it links as the page's viewer: an unlink stays, and no
 * workflow's run links it again. A page names only its own app's jobs, so it links through this step, which takes
 * the job's id as it is, as the canvas reads every job through its own steps.
 */
export default defineStep({
  type: "stadeum/canvas/link",
  description:
    "Link one of the viewer's chats, or a job, to an Initiative, Milestone or Feature, or unlink it (`unlink: true`): strut's link, kept on the chat or the job, " +
    "made as the page's viewer, so an unlink stays and no automatic pass links it again. Input { card, kind: chat|job, id, unlink? }. Output { card, kind, id, linked }.",
  effect: "write",
  input: z.object({
    card: z.string().min(1).describe("The card's ref_id: a live Initiative, Milestone or Feature"),
    kind: z.enum(["chat", "job"]),
    id: z.string().min(1).describe("The chat's session id, or the job's id"),
    unlink: z.boolean().default(false),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const n = await getNode(ctx, cfg.card, WHO);
    if (!n || !live(n.properties) || !PLAN_TYPES.includes(n.node_type)) {
      throw new Error(`${WHO}: work is linked to an Initiative, Milestone or Feature on the canvas; ${cfg.card} is none`);
    }
    await call(ctx, cfg.unlink ? "about/unlink" : "about/link", { node: cfg.card, [cfg.kind]: cfg.id }, WHO);
    return { card: cfg.card, kind: cfg.kind, id: cfg.id, linked: !cfg.unlink };
  },
});

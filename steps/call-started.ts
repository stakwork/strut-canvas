import { z, defineStep, jobRoot, shellCapability } from "strut";
import { STARTED_FILE, same, startedItems, type StartedItem } from "./_calls.js";

const WHO = "stadeum/canvas/call-started";
const SUMMARY_FILE = "summary.json";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;
/** A conversation the canvas's Jamie panel names (components/Jamie.tsx `newSession`). */
const SESSION = /^canvas-[a-z0-9-]{1,64}$/;
function callJob(job: string): string {
  // Launched from the canvas page, strut scopes `job` to the app (`app/<app>/<job>`): a call's job is the server's.
  const j = String(job ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
  if (!CALL_JOB.test(j)) throw new Error(`${WHO}: "${job}" is not a recorded call's job (call-…)`);
  return j;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(ctx: any, type: string, cfg: Record<string, unknown>): Promise<any> {
  const def = ctx.registry?.[type];
  if (!def) throw new Error(`${WHO}: step ${type} not in registry`);
  const out = await def.run(def.input.parse(cfg), ctx);
  if (typeof out === "string") throw new Error(`${WHO}: ${type}: ${out}`);
  return out;
}
/** A JSON file of the job's directory, or null when it has none or it does not parse. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readJson(ctx: any, job: string, path: string): Promise<Record<string, unknown> | null> {
  try {
    const f = await call(ctx, "job/read", { job, path, maxChars: 1024 * 1024 });
    const v: unknown = typeof f?.text === "string" ? JSON.parse(f.text) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const one = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim();

/**
 * An action item of a recorded call handed to Jamie (plans/synthesis.md §5 in stakwork/strut): Ask Jamie on the
 * Calls page opens a conversation with the item and the call's context, and this marks the item started, with the
 * conversation, beside the call's summary (`<job dir>/started.json`, which a second summary leaves alone). The
 * person whose run it is did it. An item already started is not started again: the answer is the earlier start.
 */
export default defineStep({
  type: "stadeum/canvas/call-started",
  effect: "write",
  description:
    "Mark an action item of a recorded call as handed to Jamie: { job: call-…, who, item, session } — `who` and `item` as the call's summary lists them, " +
    "kept on the call's Commitment node for it (handed_at, handed_by, handed_name, handed_session) when it has one, else in started.json. " +
    "`session` the conversation (canvas-…). Kept in <job dir>/started.json, by the run's person. Refuses an item the summary does not list. " +
    "Output: { job, who, item, at, name?, session? (yours only), already? (it was started before: this is that start) }.",
  input: z.object({
    job: z.string().describe("The call's scribe job, call-…"),
    who: z.string().min(1).max(80),
    item: z.string().min(1).max(400),
    session: z.string().describe("The conversation the item went to: canvas-…"),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const job = callJob(cfg.job);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const actor = (ctx as any).actor as string | undefined;
    if (!actor) throw new Error(`${WHO}: a person hands an item over (this run acts for nobody)`);
    const session = one(cfg.session);
    if (!SESSION.test(session)) throw new Error(`${WHO}: "${cfg.session}" is not a canvas conversation (canvas-…)`);

    // The call's Commitment for this item, when summarize wrote one: the hand-over is kept on it.
    const found = await call(ctx, "graph/query", {
      cypher:
        "MATCH (c:Commitment) WHERE c.source_ref = $job RETURN c.ref_id AS ref, c.owner AS owner, c.name AS name, " +
        "c.handed_at AS at, c.handed_by AS by, c.handed_name AS name_by, c.handed_session AS session",
      params: { job },
      maxRows: 1000,
    }).catch(() => null);
    const commitment = ((found?.rows ?? []) as Array<Record<string, unknown>>).find((r) => same(String(r["owner"] ?? ""), cfg.who) && same(String(r["name"] ?? ""), cfg.item));
    if (commitment) {
      const at = one(commitment["at"]);
      const by = one(commitment["by"]);
      const was = one(commitment["name_by"]);
      if (at && by) return { job, who: one(commitment["owner"]), item: one(commitment["name"]), at, ...(was ? { name: was } : {}), ...(by === actor ? { session: one(commitment["session"]) } : {}), already: true };
      const names = await call(ctx, "people/names", { actors: [actor] }).catch(() => null);
      const name = one(names?.people?.[actor]?.name);
      const now = new Date().toISOString();
      try {
        await call(ctx, "graph/edit-node", { ref_id: String(commitment["ref"]), node_data: { handed_at: now, handed_by: actor, handed_session: session, ...(name ? { handed_name: name } : {}) } });
        return { job, who: one(commitment["owner"]), item: one(commitment["name"]), at: now, ...(name ? { name } : {}), session, commitment: String(commitment["ref"]) };
      } catch (e) {
        // A Commitment type without the hand-over's fields: kept in started.json below, as before.
        console.warn(`${WHO}: the hand-over was not kept on ${String(commitment["ref"])}: ${String((e as Error)?.message ?? e)}`);
      }
    }

    const summary = await readJson(ctx, job, SUMMARY_FILE);
    const listed = !!commitment || (Array.isArray(summary?.["actions"]) ? (summary["actions"] as unknown[]) : []).some((a) => {
      const g = (a ?? {}) as { who?: unknown; items?: unknown };
      return same(String(g.who ?? ""), cfg.who) && Array.isArray(g.items) && g.items.some((i) => same(String(i ?? ""), cfg.item));
    });
    if (!listed) throw new Error(`${WHO}: the summary of ${job} lists no action item "${one(cfg.item)}" for ${one(cfg.who)}`);

    const items = startedItems(await readJson(ctx, job, STARTED_FILE));
    const shown = (s: StartedItem, already: boolean) => ({ job, who: s.who, item: s.item, at: s.at, ...(s.name ? { name: s.name } : {}), ...(s.by === actor ? { session: s.session } : {}), ...(already ? { already: true } : {}) });
    const earlier = items.find((s) => same(s.who, cfg.who) && same(s.item, cfg.item));
    if (earlier) return shown(earlier, true);

    const names = await call(ctx, "people/names", { actors: [actor] }).catch(() => null);
    const name = one(names?.people?.[actor]?.name);
    const started: StartedItem = { who: one(cfg.who), item: one(cfg.item), session, by: actor, ...(name ? { name } : {}), at: new Date().toISOString() };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const services = (ctx as any).services as { dataDir?: string; shell?: (r: any) => Promise<{ code: number | null; stdout: string; stderr?: string }> } | undefined;
    const dataDir = services?.dataDir;
    if (!dataDir) throw new Error(`${WHO}: this server keeps no job directories (no dataDir)`);
    const shell = services?.shell ?? shellCapability();
    // Written whole, then moved into place: a reader never sees half a file.
    const r = await shell({
      cmd: "sh",
      args: ["-c", `cat > "$1/${STARTED_FILE}.tmp" && mv "$1/${STARTED_FILE}.tmp" "$1/${STARTED_FILE}"`, "sh", jobRoot(dataDir, job)],
      cwd: dataDir,
      stdin: JSON.stringify({ items: [...items, started] }, null, 2) + "\n",
      timeoutMs: 30_000,
      maxOutputChars: 64 * 1024,
    });
    if (r.code !== 0) throw new Error(`${WHO}: ${String(r.stderr ?? r.stdout).trim() || `exit ${r.code}`}`);
    return shown(started, false);
  },
});

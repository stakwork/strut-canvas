import { z, defineStep, jobRoot, shellCapability } from "strut";

const WHO = "stadeum/canvas/call-upkeep";
const UPKEEP_FILE = "upkeep.json";
const CALL_JOB = /^call-[A-Za-z0-9_-]{1,64}$/;

const removed = z.object({ ref_id: z.string(), node_type: z.string().optional(), name: z.string().optional(), kept: z.string().nullable().optional() }).passthrough();
const linked = z.object({ job: z.string(), feature: z.string(), name: z.string().optional() }).passthrough();
type Removed = z.infer<typeof removed>;
type Linked = z.infer<typeof linked>;

/**
 * Keeps what a call's upkeep pass did beside its summary (`<job dir>/upkeep.json`), where the Calls page reads it:
 * the cards it merged into the card they repeat (each still restorable) and the jobs it put on features. A pass run
 * again adds to what the call's earlier passes did, so a second Summarize never forgets the first.
 */
export default defineStep({
  type: "stadeum/canvas/call-upkeep",
  effect: "write",
  description:
    "Keep a call's upkeep pass with the call (<job dir>/upkeep.json): { merged, linked, removed: [{ ref_id, node_type, name, kept }], links: [{ job, feature, name }], at }, " +
    "added to what the call's earlier passes kept. With no `job` (a pass over a time, not a call) nothing is kept. Output: what is kept, or { kept: false }.",
  input: z.object({
    job: z.string().optional().describe("The call's scribe job, call-…"),
    removed: z.array(removed).nullish(),
    linked: z.array(linked).nullish(),
  }),
  output: z.any(),
  async run(cfg, ctx) {
    const raw = String(cfg.job ?? "").trim().replace(/^app\/.+\/(call-[A-Za-z0-9_-]{1,64})$/, "$1");
    if (!raw) return { kept: false };
    if (!CALL_JOB.test(raw)) throw new Error(`${WHO}: "${cfg.job}" is not a recorded call's job (call-…)`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const services = (ctx as any).services as { dataDir?: string; shell?: (r: any) => Promise<{ code: number | null; stdout: string; stderr?: string }> } | undefined;
    const dataDir = services?.dataDir;
    if (!dataDir) throw new Error(`${WHO}: this server keeps no job directories (no dataDir)`);
    const shell = services?.shell ?? shellCapability();
    const dir = jobRoot(dataDir, raw);
    const before = await shell({ cmd: "sh", args: ["-c", `cat "$1/${UPKEEP_FILE}" 2>/dev/null || true`, "sh", dir], cwd: dataDir, timeoutMs: 30_000, maxOutputChars: 4 * 1024 * 1024 });
    let was: { removed?: Removed[]; links?: Linked[] } = {};
    try { was = JSON.parse(before.stdout || "{}"); } catch { was = {}; }
    const gone = new Map<string, Removed>();
    for (const r of [...(was.removed ?? []), ...(cfg.removed ?? [])]) if (r?.ref_id) gone.set(r.ref_id, { ref_id: r.ref_id, ...(r.node_type ? { node_type: r.node_type } : {}), ...(r.name ? { name: r.name } : {}), ...(r.kept ? { kept: r.kept } : {}) });
    const links = new Map<string, Linked>();
    for (const l of [...(was.links ?? []), ...(cfg.linked ?? [])]) if (l?.job && l.feature) links.set(`${l.job} ${l.feature}`, { job: l.job, feature: l.feature, ...(l.name ? { name: l.name } : {}) });
    const kept = {
      merged: gone.size,
      linked: new Set([...links.values()].map((l) => l.job)).size,
      removed: [...gone.values()],
      links: [...links.values()],
      at: new Date().toISOString(),
    };
    const r = await shell({
      cmd: "sh",
      args: ["-c", `mkdir -p "$1" && cat > "$1/${UPKEEP_FILE}.tmp" && mv "$1/${UPKEEP_FILE}.tmp" "$1/${UPKEEP_FILE}"`, "sh", dir],
      cwd: dataDir,
      stdin: JSON.stringify(kept, null, 2) + "\n",
      timeoutMs: 30_000,
      maxOutputChars: 64 * 1024,
    });
    if (r.code !== 0) throw new Error(`${WHO}: ${String(r.stderr ?? r.stdout).trim() || `exit ${r.code}`}`);
    return { kept: true, job: raw, ...kept };
  },
});

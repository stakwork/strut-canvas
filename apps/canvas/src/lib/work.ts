// The work Jamie starts from a recorded call, and what it delivers, for the
// transcript view. The link is exact: Jamie's reply line names the
// orchestrator turn it answers (`turn`, on the line voice sends), and a job a
// turn started records that turn (`startedBy.runId`) — the server step
// `stadeum/canvas/call-work` lists the jobs some turn of the call started,
// with their CURRENT deliverables (never every file they wrote).
//
// Results are kept apart from the lines: they never take a line number (cards
// cite lines by `n`), and are merged into the stream by time only when drawn.
// A result lands at the newest end when it is ready, at the time it landed,
// and a replay shows it at that moment too.
//
// Nothing here polls. The list is read when a Jamie line with a new turn comes
// (the channel brings it), and again when a job running ends (its run is
// long-polled while it runs). A recording's frames come on the job's own
// updates (`stadeum/canvas/work-updates`, a long-poll over `job/updates`).
import type { Bubble, Line, LineArtifact } from "./transcript";

export interface WorkArtifact {
  id: string;
  kind: string;
  title: string;
  url?: string;
  path?: string;
  runId?: string;
  /** When it landed: the end of the run that delivered it (ISO). */
  at?: string;
  summary?: string;
  label?: string;
  content?: unknown;
  app?: { name: string; version?: string; hash?: string };
  [k: string]: unknown;
}

export interface Work {
  job: string;
  title: string;
  /** The turn that started it: the one a Jamie reply line names. */
  turn: string;
  session?: string;
  state: "running" | "done" | "failed";
  startedAt: string | null;
  finishedAt?: string;
  /** Its newest run: the run its files are read through. */
  runId: string | null;
  workflow: string;
  artifacts: WorkArtifact[];
}

/** A recording a running job is making now, from its updates (kind `walkthrough`). */
export interface Recording {
  job: string;
  /** The manifest, relative to the job's files. */
  rel: string;
  url: string;
  title?: string;
  state: string;
  frames: number;
  /** When its first frame landed (epoch ms). */
  at: number;
}

/** One result in the stream: a deliverable (or a recording on its way to being one) of a job the call started. */
export interface Result {
  key: string;
  job: string;
  turn: string;
  /** Epoch ms: when it landed. Its place in the stream. */
  at: number;
  artifact: WorkArtifact;
  workflow: string;
  runId: string;
  /** A walkthrough's manifest, relative to the job's files. */
  manifest?: string;
  /** Still being recorded: frames so far. */
  live?: Recording;
  /** Re-timed by a simulated call (`simturn=`). */
  sim?: boolean;
  /** ATTACHED by Jamie to a reply (the turn's own artifact), not delivered by work it started. */
  attached?: boolean;
  /** The line it came on (an attached result): where its back-link goes. */
  line?: number;
  /** `<job>#<artifact id>`, when both are known: a second way to tell the same deliverable. */
  ident?: string;
}

export type StreamItem = { type: "bubble"; key: string; bubble: Bubble } | { type: "result"; key: string; result: Result };

const ms = (v: unknown): number => {
  const t = typeof v === "number" ? v : Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : NaN;
};

/** The turns a call's Jamie lines answer, oldest first, once each. */
export function turnsOf(lines: readonly Line[]): string[] {
  const out: string[] = [];
  for (const l of lines) if (l.source === "jamie" && l.turn && !out.includes(l.turn)) out.push(l.turn);
  return out;
}

/** Each turn's reply line: the first Jamie line naming it. */
export function replyLines(lines: readonly Line[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) if (l.source === "jamie" && l.turn && !out.has(l.turn)) out.set(l.turn, l.n);
  return out;
}

/** The job a `/jobs/<job>/files/…` link is a file of. */
export function jobOfLink(url: string | undefined): string | null {
  const m = /^\/jobs\/([^/?#]+)\/files\//.exec(url ?? "");
  return m ? decodeURIComponent(m[1]!) : null;
}

/** A job's file, relative to its files, from what a deliverable names (`path`, or a `/jobs/<job>/files/…` link). */
export function jobRel(a: { url?: string; path?: string }, job: string): string | null {
  if (a.path) return a.path.replace(/^\/+/, "");
  const m = /^\/jobs\/([^/]+)\/files\/([^?#]+)/.exec(a.url ?? "");
  if (!m || decodeURIComponent(m[1]!) !== job) return null;
  return decodeURIComponent(m[2]!);
}

/** A recording's manifest, from its entry: a directory listed means the manifest inside. */
export function manifestOf(a: { kind?: string; url?: string; path?: string }, job: string): string | null {
  // A recording, declared or named by its manifest (an attachment may carry no kind).
  if (a.kind !== "walkthrough" && !/(^|\/)walkthrough\.json$/.test(a.path ?? (a.url ?? "").split(/[?#]/, 1)[0]!)) return null;
  const rel = jobRel(a, job);
  if (!rel) return null;
  return rel.endsWith("walkthrough.json") ? rel : `${rel.replace(/\/+$/, "")}/walkthrough.json`;
}

/**
 * What a result IS, wherever it came from (work a turn started, a reply that attached it, a job's end line), so each
 * shows once: a job's file (a recording by its manifest, `<job>:wt:<manifest>`, the key its live card has too), an
 * app at a version, a link; else the job's artifact id.
 */
export function resultKey(job: string, a: { id: string; kind?: string; url?: string; path?: string; app?: { name: string; version?: string } }): string {
  const fileJob = jobOfLink(a.url) ?? (a.path && job ? job : null);
  if (fileJob) {
    const m = manifestOf(a, fileJob);
    if (m) return `${fileJob}:wt:${m}`;
    const rel = jobRel(a, fileJob);
    if (rel) return `${fileJob}:file:${rel}`;
  }
  if (a.app?.name) return `app:${a.app.name}@${a.app.version ?? ""}`;
  if (a.url) return `url:${pathOf(a.url)}`;
  return `${job}:${a.id}`;
}

/**
 * The results of a call's work: every current deliverable of each job, and — while a job runs — each recording it
 * is making, as the card that becomes its deliverable (the same key, so it stays where it landed). `seen` holds the
 * time a result was first seen on this page, kept so a recording that becomes a deliverable keeps its place.
 */
export function resultsOf(work: readonly Work[], recordings: readonly Recording[], seen: ReadonlyMap<string, number>, now: number): Result[] {
  const out: Result[] = [];
  for (const w of work) {
    const runId = w.runId;
    if (!runId) continue;
    const keys = new Set<string>();
    for (const a of w.artifacts) {
      const key = resultKey(w.job, a);
      if (keys.has(key)) continue;
      keys.add(key);
      const manifest = manifestOf(a, w.job);
      const at = seen.get(key) ?? (ms(a.at) || ms(w.finishedAt) || now);
      out.push({ key, job: w.job, turn: w.turn, at, artifact: a, workflow: w.workflow, runId, ...(manifest ? { manifest } : {}), ident: `${w.job}#${a.id}` });
    }
    if (w.state !== "running") continue;
    for (const r of recordings) {
      if (r.job !== w.job) continue;
      const key = `${w.job}:wt:${r.rel}`;
      if (keys.has(key)) continue;
      keys.add(key);
      out.push({
        key,
        job: w.job,
        turn: w.turn,
        at: seen.get(key) ?? r.at,
        artifact: { id: key, kind: "walkthrough", title: r.title || "Recording", url: r.url },
        workflow: w.workflow,
        runId,
        manifest: r.rel,
        live: r,
      });
    }
  }
  return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** The jobs whose files Jamie's lines carry (a reply's attachments, a job's end): each one's run is what a file is read
 *  through. */
export function attachedJobs(lines: readonly Line[]): string[] {
  const out = new Set<string>();
  for (const l of lines) {
    if (l.source !== "jamie" || !l.artifacts?.length) continue;
    if (l.job) out.add(l.job);
    for (const a of l.artifacts) {
      const j = jobOfLink(a.url) ?? a.job;
      if (j) out.add(j);
    }
  }
  return [...out];
}

/** The jobs Jamie's lines say ended (a job's end line carries `job`), and when. */
export function endedJobs(lines: readonly Line[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) if (l.source === "jamie" && l.job && !out.has(l.job)) out.set(l.job, l.at);
  return out;
}

const pathOf = (url: string | undefined) => {
  const p = (url ?? "").split(/[?#]/, 1)[0]!;
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
/** One deliverable twice: the same file or link, or the same app (and version, when both say). */
export function sameArtifact(a: { url?: string; app?: { name: string; version?: string } }, b: { url?: string; app?: { name: string; version?: string } }): boolean {
  if (a.url && b.url && pathOf(a.url) === pathOf(b.url)) return true;
  if (a.app?.name && b.app?.name && a.app.name === b.app.name) return !a.app.version || !b.app.version || a.app.version === b.app.version;
  return false;
}

/**
 * What Jamie's lines carry: a reply's attachments (the turn's own artifacts) and a job's end line's deliverables. Each
 * is a result card timed at its line, so it lands at the newest end when the line comes. A job's file is read through
 * that job's run (`runs`); a link, an app or words need none. A job's end line ties its results to its job (and so to
 * the turn that started it) even when it carries no turn. Whether one is already shown is `combineResults`'s to say.
 */
export function attachedOf(lines: readonly Line[], runs: ReadonlyMap<string, { workflow: string; runId: string }>, work: readonly Work[]): Result[] {
  const out: Result[] = [];
  for (const l of lines) {
    if (l.source !== "jamie" || !l.artifacts?.length) continue;
    const ofJob = l.job ? work.find((w) => w.job === l.job) : undefined;
    l.artifacts.forEach((a, i) => {
      const job = jobOfLink(a.url) ?? a.job ?? l.job ?? "";
      const run = job ? runs.get(job) : undefined;
      const manifest = job && run ? manifestOf(a, job) : null;
      const artifact: WorkArtifact = { ...(a as LineArtifact), id: a.id ?? `attached-${i + 1}`, kind: a.kind ?? (manifest ? "walkthrough" : a.app ? "app" : "url") };
      out.push({
        key: resultKey(job, { ...a, id: a.id ?? `att:${l.n}:${i}` }),
        job,
        turn: l.turn ?? ofJob?.turn ?? "",
        at: l.at,
        artifact,
        workflow: run?.workflow ?? "job",
        runId: run?.runId ?? "",
        ...(manifest ? { manifest } : {}),
        attached: true,
        line: l.n,
        ...(a.id && job ? { ident: `${job}#${a.id}` } : {}),
      });
    });
  }
  return out;
}

/**
 * Every result once. The work's come first (they know their run and a recording's live state), then what lines carry,
 * each skipped when one already shown is the same thing (`resultKey`) or the same job's same artifact id — so a job's
 * end line never doubles its work's deliverables, whichever turn they were found by. A result keeps the time it was
 * first seen (`seen`), so one that moves from a line's copy to the work's stays where it landed.
 */
export function combineResults(fromWork: readonly Result[], fromLines: readonly Result[], seen: Map<string, number>): Result[] {
  const keys = new Set<string>();
  const idents = new Set<string>();
  const out: Result[] = [];
  for (const r of [...fromWork, ...fromLines]) {
    if (keys.has(r.key) || (r.ident && idents.has(r.ident))) continue;
    keys.add(r.key);
    if (r.ident) idents.add(r.ident);
    const at = seen.get(r.key) ?? r.at;
    if (!seen.has(r.key)) seen.set(r.key, at);
    out.push(at === r.at ? r : { ...r, at });
  }
  return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}

/** The stream: bubbles in their order, each result placed before the first bubble said after it landed. */
export function mergeStream(bubbles: readonly Bubble[], results: readonly Result[]): StreamItem[] {
  const out: StreamItem[] = [];
  let j = 0;
  for (const b of bubbles) {
    const first = b.lines[0]!.at;
    while (j < results.length && results[j]!.at < first) {
      out.push({ type: "result", key: `r:${results[j]!.key}`, result: results[j]! });
      j++;
    }
    out.push({ type: "bubble", key: b.key, bubble: b });
  }
  for (; j < results.length; j++) out.push({ type: "result", key: `r:${results[j]!.key}`, result: results[j]! });
  return out;
}

/** The label on Jamie's reply line: working, recording, done (jumping to the first result shown), or failed. */
export interface WorkLabel {
  state: "working" | "recording" | "done" | "failed";
  text: string;
  /** The result the label jumps to (done). */
  target?: string;
}

export function labelOf(turn: string | null, work: readonly Work[], shown: readonly Result[], recordings: readonly Recording[], line?: number): WorkLabel | null {
  const mine = turn ? work.filter((w) => w.turn === turn) : [];
  const jobs = new Set(mine.map((w) => w.job));
  // Its results: its work's (wherever they came from: the work, or a job's end line), what it attached, and what this line carries.
  const results = shown
    .filter((r) => (r.job && jobs.has(r.job)) || (turn && r.turn === turn) || (line !== undefined && r.attached && r.line === line))
    .sort((a, b) => a.at - b.at);
  // Only attachments: there is nothing to wait on, so it is done the moment the line (and so they) are shown.
  if (!mine.length) return results.length ? { state: "done", text: "Done →", target: results[0]!.key } : null;
  const running = mine.filter((w) => w.state === "running");
  const rec = recordings.find((r) => jobs.has(r.job) && r.state === "recording");
  if (running.length) {
    if (rec) return { state: "recording", text: `recording · ${rec.frames} frame${rec.frames === 1 ? "" : "s"}`, target: `${rec.job}:wt:${rec.rel}` };
    return { state: "working", text: "Jamie · working…" };
  }
  const delivered = mine.some((w) => w.artifacts.length);
  // In a replay a job's results come at the moment they landed: until then it is still working.
  if (delivered && !results.length) return { state: "working", text: "Jamie · working…" };
  if (results.length) return { state: "done", text: "Done →", target: results[0]!.key };
  if (mine.every((w) => w.state === "failed")) return { state: "failed", text: "Jamie · stopped" };
  return { state: "done", text: "Done" };
}

/** How a replay or a page that is behind shows results: those landed by `until` (null: all). */
export const landedBy = (results: readonly Result[], until: number | null) => (until === null ? results : results.filter((r) => r.at <= until));

// ---------------------------------------------------------------- simulation (deep link `simturn=`)

/** A simulated call's work (`simturn=<runId>,…`): real jobs those turns started, re-timed as if started by the
 *  reply lines just played — running for a while, a recording's frames arriving one at a time (`simlive=1`), then
 *  done — so a look can see a result land at the newest end, the label move from working to done, and a recording
 *  grow. Only the timing is made up: the jobs, their deliverables and their files are real. */
export const SIM_WORK_MS = 8_000;
export const SIM_FRAME_MS = 1_500;
export const SIM_REC_START_MS = 2_000;

export function simWork(work: readonly Work[], replyAt: ReadonlyMap<string, number>, frames: ReadonlyMap<string, number>, live: boolean, now: number): { work: Work[]; recordings: Recording[]; settled: boolean } {
  const out: Work[] = [];
  const recordings: Recording[] = [];
  let settled = true;
  for (const w of work) {
    const base = replyAt.get(w.turn);
    if (base === undefined) continue;
    const wts = w.artifacts.map((a) => manifestOf(a, w.job)).filter((m): m is string => !!m);
    const recMs = live ? Math.max(0, ...wts.map((m) => SIM_REC_START_MS + (frames.get(`${w.job}:${m}`) ?? 0) * SIM_FRAME_MS)) : 0;
    const done = base + Math.max(SIM_WORK_MS, recMs + 1_500);
    if (now < done) {
      settled = false;
      const { finishedAt: _done, ...rest } = w;
      out.push({ ...rest, state: "running", artifacts: [] });
      if (live)
        for (const m of wts) {
          const start = base + SIM_REC_START_MS;
          const total = frames.get(`${w.job}:${m}`) ?? 0;
          if (now < start || !total) continue;
          const n = Math.min(total, 1 + Math.floor((now - start) / SIM_FRAME_MS));
          recordings.push({ job: w.job, rel: m, url: `/jobs/${w.job}/files/${m}`, state: n < total ? "recording" : "done", frames: n, at: start });
        }
    } else {
      out.push({ ...w, state: w.state === "running" ? "done" : w.state, finishedAt: new Date(done).toISOString(), artifacts: w.artifacts.map((a) => ({ ...a, at: new Date(done).toISOString() })) });
    }
  }
  return { work: out, recordings, settled };
}

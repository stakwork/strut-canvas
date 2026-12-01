// What Jamie's work from a call delivered, in the transcript: a card per
// result in the stream (one card wide, so the stream's windowing holds), the
// result LARGE above the stream on a click, the label on Jamie's reply line,
// and the feeds that keep a running job's results live. Every deliverable is
// drawn by Jamie's own renderers, compiled in from strut/jamie and strut/views
// — the artifact card (its pull request card with live checks, an app's
// version, a page, a file) and the walkthrough player (`compact` in the card,
// `full` large) — nothing copied.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from "react";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { isInFlight, useRun, useRunFile, useStrutClient, type RunFile } from "@strut/kit";
import { ArtifactView, WalkthroughPlayer } from "strut/views";
import { ArtifactCard, type TurnRuns } from "strut/jamie/components/ArtifactCard";
import { cardWord, placeArtifact } from "strut/jamie/lib/artifacts";
import { attachedJobs, attachedOf, combineResults, endedJobs, jobRel, labelOf, replyLines, resultsOf, simWork, turnsOf, type Recording, type Result, type Work, type WorkLabel } from "../lib/work";
import type { Line } from "../lib/transcript";

const CALL_WORK = "stadeum/canvas/call-work";
const WORK_UPDATES = "stadeum/canvas/work-updates";
/** How long one read of a job's updates waits for something new (the step's cap is 55 s). */
const FEED_WAIT_MS = 50_000;

const ms = (v: unknown): number => {
  const t = typeof v === "number" ? v : Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : NaN;
};
const fileKey = (workflow: string, runId: string, path: string) => ["strut", "run/files", workflow, runId, path];
const runsOf = (r: Pick<Result, "job" | "workflow" | "runId">): TurnRuns => {
  // An attached link, app or words has no run (and a job file whose job is not here none either).
  if (!r.runId || !r.job) return { byJob: new Map(), byRun: new Map() };
  const run = { workflow: r.workflow, runId: r.runId };
  return { byJob: new Map([[r.job, run]]), byRun: new Map([[r.runId, run]]) };
};
type Ref = Parameters<typeof ArtifactCard>[0]["artifact"];

export interface SimWorkOpts {
  turns: string[];
  live: boolean;
}

export interface CallWork {
  work: Work[];
  recordings: Recording[];
  /** Every result, in the order they landed. */
  results: Result[];
  /** A turn's reply line. */
  replyLine: Map<string, number>;
  /** The label on a Jamie line: by the turn it answers, or (a line with no turn) by the line's own attachments. */
  label: (turn: string | null, shown: readonly Result[], line?: number) => WorkLabel | null;
  /** The feeds for the jobs running now: rendered (they draw nothing). */
  feeds: ReactElement[];
  /** The results of the turns simulated (`simturn=`). */
  sim: Set<string>;
}

/**
 * A call's work and its results. Read when the call's Jamie lines name a new turn (the channel brings the line, so
 * the key changes); again when a running job's run ends; a running job's recordings come on its updates. No timer.
 */
export function useCallWork(job: string | null, lines: readonly Line[], simOpts: SimWorkOpts | null): CallWork {
  const client = useStrutClient();
  const qc = useQueryClient();
  const turns = useMemo(() => turnsOf(lines), [lines]);
  // The jobs whose files Jamie's replies attached: read through a run of theirs, which the same call names.
  const attached = useMemo(() => attachedJobs(lines), [lines]);
  const q = useQuery({
    queryKey: ["ic", "call-work", job, turns.join(","), attached.join(",")],
    enabled: !!job && (turns.length > 0 || attached.length > 0),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    queryFn: () => client.run<{ work: Work[]; runs?: Record<string, { workflow: string; runId: string }> }>(CALL_WORK, { job, turns, attached }),
  });
  const read = useMemo(() => (turns.length ? q.data?.work ?? [] : []), [q.data, turns.length]);
  const runs = useMemo(() => new Map(Object.entries(q.data?.runs ?? {})), [q.data]);
  // A job's end line (`job`, with or without a turn) says its work is over before the list is read again: it is done
  // now, and the list is read again for what it delivered (once, on that line; no timer).
  const ended = useMemo(() => endedJobs(lines), [lines]);
  const raw = useMemo(() => read.map((w) => (w.state === "running" && ended.has(w.job) ? { ...w, state: "done" as const } : w)), [read, ended]);
  const endedRunning = read.filter((w) => w.state === "running" && ended.has(w.job)).map((w) => w.job).join(",");
  const refresh = useCallback(() => void qc.invalidateQueries({ queryKey: ["ic", "call-work", job] }), [qc, job]);
  useEffect(() => {
    if (endedRunning) refresh();
  }, [endedRunning]);

  // Recordings a running job is making, from its updates: by job and manifest, the first frame's time kept.
  const [recs, setRecs] = useState<ReadonlyMap<string, Recording>>(new Map());
  useEffect(() => setRecs(new Map()), [job]);
  const onRecording = useCallback((r: Recording) => {
    setRecs((m) => {
      const k = `${r.job}:${r.rel}`;
      const was = m.get(k);
      if (was && was.frames === r.frames && was.state === r.state) return m;
      const n = new Map(m);
      n.set(k, { ...r, at: was?.at ?? r.at });
      return n;
    });
  }, []);

  // A simulated call (`simturn=`): the real work of those turns, re-timed from the reply lines just played.
  const sim = useMemo(() => new Set(simOpts?.turns ?? []), [simOpts?.turns.join(",")]);
  const lineAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lines) if (l.source === "jamie" && l.turn && sim.has(l.turn) && !m.has(l.turn)) m.set(l.turn, l.at);
    return m;
  }, [lines, sim]);
  const simManifests = useMemo(
    () => (simOpts?.live ? raw.filter((w) => sim.has(w.turn) && w.runId).flatMap((w) => w.artifacts.filter((a) => a.kind === "walkthrough").map((a) => ({ w, rel: jobRel(a, w.job) })).filter((x) => !!x.rel)) : []),
    [raw, sim, simOpts?.live],
  );
  const manifests = useQueries({
    queries: simManifests.map(({ w, rel }) => ({
      queryKey: fileKey(w.workflow, w.runId!, rel!),
      staleTime: Infinity,
      queryFn: () => client.run<RunFile>("run/files", { workflow: w.workflow, runId: w.runId, path: rel }),
    })),
  });
  const frames = useMemo(() => {
    const m = new Map<string, number>();
    simManifests.forEach(({ w, rel }, i) => {
      try {
        const n = (JSON.parse(String(manifests[i]?.data?.text ?? "")) as { frames?: unknown[] }).frames?.length ?? 0;
        m.set(`${w.job}:${rel}`, n);
      } catch {
        /* not read yet */
      }
    });
    return m;
  }, [simManifests, manifests.map((x) => x.dataUpdatedAt).join(",")]);
  const [now, setNow] = useState(() => Date.now());
  const simmed = useMemo(() => (sim.size ? simWork(raw.filter((w) => sim.has(w.turn)), lineAt, frames, !!simOpts?.live, now) : null), [raw, sim, lineAt, frames, simOpts?.live, now]);
  useEffect(() => {
    if (!simmed || simmed.settled) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [simmed?.settled, !!simmed]);

  const work = useMemo(() => (simmed ? [...raw.filter((w) => !sim.has(w.turn)), ...simmed.work] : raw), [raw, simmed, sim]);
  const recordings = useMemo(() => [...recs.values(), ...(simmed?.recordings ?? [])], [recs, simmed]);
  // When each result was first seen here: a recording that becomes a deliverable keeps its place.
  const seen = useRef(new Map<string, number>());
  useEffect(() => seen.current.clear(), [job]);
  const results = useMemo(() => {
    const out = resultsOf(work, recordings, seen.current, Date.now());
    for (const r of out) if (sim.has(r.turn)) r.sim = true;
    // What Jamie's lines carry (a reply's attachments, a job's end), timed at their lines; each result shows once.
    return combineResults(out, attachedOf(lines, runs, work), seen.current);
  }, [work, recordings, sim, lines, runs]);
  const replyLine = useMemo(() => replyLines(lines), [lines]);
  const label = useCallback((turn: string | null, shown: readonly Result[], line?: number) => labelOf(turn, work, shown, recordings, line), [work, recordings]);
  const feeds = useMemo(
    () => raw.filter((w) => w.state === "running" && w.runId && !sim.has(w.turn)).map((w) => <WorkFeed key={w.job} work={w} onRecording={onRecording} onEnded={refresh} />),
    [raw, sim, onRecording, refresh],
  );
  return { work, recordings, results, replyLine, label, feeds, sim };
}

/** A running job, followed: its run long-polled to its end (then the list is read again), its updates long-polled for
 *  the recordings it makes (each frame re-reads the manifest the cards play). Draws nothing. */
function WorkFeed({ work, onRecording, onEnded }: { work: Work; onRecording: (r: Recording) => void; onEnded: () => void }) {
  const client = useStrutClient();
  const qc = useQueryClient();
  const run = useRun(work.workflow, work.runId ?? undefined, { live: true });
  const ended = !!run.data && !isInFlight(run.data);
  useEffect(() => {
    if (ended) onEnded();
  }, [ended]);
  useEffect(() => {
    let stop = false;
    let since: string | undefined;
    let fails = 0;
    void (async () => {
      while (!stop) {
        try {
          const a = await client.run<{ cursor?: string; reset?: boolean; updates?: Array<Record<string, unknown>> }>(WORK_UPDATES, { job: work.job, ...(since ? { since } : {}), wait: FEED_WAIT_MS });
          if (stop) return;
          fails = 0;
          since = a.cursor ?? since;
          for (const u of a.updates ?? []) {
            if (u["kind"] !== "walkthrough" || typeof u["url"] !== "string") continue;
            const rel = jobRel({ url: u["url"] }, work.job);
            if (!rel || !work.runId) continue;
            const detail = (u["detail"] ?? {}) as { frames?: unknown };
            onRecording({
              job: work.job,
              rel,
              url: u["url"],
              ...(typeof u["title"] === "string" ? { title: u["title"] } : {}),
              state: typeof u["state"] === "string" ? u["state"] : "recording",
              frames: Number(detail.frames) || 0,
              at: ms(u["at"]) || Date.now(),
            });
            void qc.invalidateQueries({ queryKey: fileKey(work.workflow, work.runId, rel) });
          }
        } catch {
          fails++;
          await new Promise((r) => setTimeout(r, Math.min(30_000, 1_000 * 2 ** fails)));
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [work.job, work.runId]);
  return null;
}

/** A simulated recording's manifest so far: its first `frames` frames, still recording until it has them all. */
function soFar(file: RunFile | undefined, live: Recording | undefined): RunFile | undefined {
  if (!file || !live || typeof file.text !== "string") return file;
  try {
    const m = JSON.parse(file.text) as { frames?: unknown[]; status?: string };
    const frames = (m.frames ?? []).slice(0, live.frames);
    return { ...file, text: JSON.stringify({ ...m, frames, status: live.state === "recording" ? "recording" : m.status }) };
  } catch {
    return file;
  }
}

/** A recording, played by Jamie's walkthrough player. Its manifest is read here, once, and again only when the job's
 *  updates say a frame landed; the player is handed it, so it never polls on its own. */
function Recorded({ r, mode }: { r: Result; mode: "compact" | "full" }) {
  const qc = useQueryClient();
  const real = useRunFile(r.workflow, r.runId, r.manifest ?? "", { enabled: !!r.manifest });
  // A simulated recording plays a manifest of its own (a sibling path, never read), growing a frame at a time.
  const simPath = r.sim && r.live && r.manifest ? r.manifest.replace(/[^/]*$/, "sim-walkthrough.json") : null;
  const file = simPath ? soFar(real.data, r.live) : real.data;
  useEffect(() => {
    if (simPath && file) qc.setQueryData(fileKey(r.workflow, r.runId, simPath), file);
  }, [simPath, file?.text]);
  if (!r.manifest) return null;
  if (!file) return real.isError ? <p className="tv-result-note">The recording could not be read.</p> : <div className="tv-result-wait" aria-hidden="true" />;
  return <WalkthroughPlayer workflow={r.workflow} runId={r.runId} path={simPath ?? r.manifest} file={file} mode={mode} />;
}

/** What a result is, in a word (Jamie's own words for a deliverable). */
const wordOf = (r: Result) => (r.live && r.live.state === "recording" ? "recording…" : cardWord(r.artifact as Ref, r.manifest ?? ""));
const hhmm = (at: number) => (at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
/** A press on something the card's content handles itself (a control, a link, the player's slider) is not the card's. */
const own = (e: ReactMouseEvent) => !!(e.target as HTMLElement).closest("button, a, input, select, textarea, [role=slider], [data-testid=walkthrough-steps]");

/** A result in the stream: one card wide. A click opens it large above the stream; its back-link goes to Jamie's line. */
export function ResultCard({ r, line, flash, open, onOpen, onLine }: { r: Result; line: number | undefined; flash: boolean; open: boolean; onOpen: () => void; onLine: () => void }) {
  const runs = useMemo(() => runsOf(r), [r.job, r.runId, r.workflow]);
  const place = useMemo(() => (r.manifest ? null : placeArtifact(r.artifact as Ref, runs)), [r.artifact, r.manifest, runs]);
  const shot = place?.show === "file" && place.kind === "image" ? place : null;
  return (
    <article
      className={`tv-bubble tv-result${flash ? " tv-flash" : ""}${open ? " tv-result-open" : ""}`}
      data-result={r.key}
      data-testid="transcript-result"
      onClick={(e) => {
        if (!own(e)) onOpen();
      }}
    >
      <header>
        <span className="tv-result-icon" aria-hidden="true">◆</span>
        <b>{r.artifact.title}</b>
        <time>{hhmm(r.at)}</time>
      </header>
      <div className="tv-result-body">
        {r.manifest ? (
          <Recorded r={r} mode="compact" />
        ) : shot ? (
          <div className="tv-result-shot">
            <ArtifactView workflow={r.workflow} runId={r.runId} path={shot.path} />
          </div>
        ) : (
          <ArtifactCard artifact={r.artifact as Ref} runs={runs} job={r.job} />
        )}
      </div>
      <footer className="tv-result-foot">
        <span className="tv-result-word">{wordOf(r)}</span>
        {line !== undefined && (
          <button type="button" className="tv-cite tv-back" title="Jamie's line that started this" onClick={onLine}>
            ← Jamie's line
          </button>
        )}
        <button type="button" className="tv-cite" onClick={onOpen} aria-pressed={open}>
          {open ? "Shown above" : "Open large ↑"}
        </button>
      </footer>
    </article>
  );
}

/** The result LARGE, in the room above the stream, the conversation still in view under it. Presses and the wheel in
 *  here are its own: they never pan the stream or the canvas. */
export function BigResult({ r, line, onClose, onLine, onCard }: { r: Result; line: number | undefined; onClose: () => void; onLine: () => void; onCard: () => void }) {
  const runs = useMemo(() => runsOf(r), [r.job, r.runId, r.workflow]);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !(e.target as HTMLElement | null)?.closest?.("input, textarea") && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <section className="tv-big" data-testid="transcript-result-large" aria-label={r.artifact.title} onPointerDown={stop} onWheel={stop}>
      <header className="tv-big-head">
        <b>{r.artifact.title}</b>
        <span className="tv-result-word">{wordOf(r)}</span>
        <time>{hhmm(r.at)}</time>
        <span className="tv-big-acts">
          {line !== undefined && (
            <button type="button" className="tv-cite tv-back" onClick={onLine}>
              ← Jamie's line
            </button>
          )}
          <button type="button" className="tv-cite" onClick={onCard}>
            In the transcript →
          </button>
          <button type="button" className="tv-big-x" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            ×
          </button>
        </span>
      </header>
      <div className="tv-big-body">
        {r.manifest ? (
          <div className="tv-big-wt">
            <Recorded r={r} mode="full" />
          </div>
        ) : (
          <div className="tv-big-card">
            <ArtifactCard artifact={r.artifact as Ref} runs={runs} job={r.job} defaultOpen />
          </div>
        )}
      </div>
    </section>
  );
}

/** On Jamie's reply line: what the work it started is doing; done, a jump to its result. */
export function WorkTag({ label, onJump }: { label: WorkLabel; onJump: (key: string) => void }) {
  const go = label.target;
  return go ? (
    <button type="button" className={`tv-work tv-work-${label.state}`} data-testid="transcript-work" onClick={() => onJump(go)}>
      {label.state === "working" || label.state === "recording" ? <i className="tv-work-dot" aria-hidden="true" /> : null}
      {label.text}
    </button>
  ) : (
    <span className={`tv-work tv-work-${label.state}`} data-testid="transcript-work">
      {label.state === "working" || label.state === "recording" ? <i className="tv-work-dot" aria-hidden="true" /> : null}
      {label.text}
    </span>
  );
}

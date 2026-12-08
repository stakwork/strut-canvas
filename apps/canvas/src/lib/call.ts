// One call's transcript as the page holds it: the stored lines read with
// `stadeum/canvas/transcript` (again, from the last one, while the call is not
// done), merged with what the live channel brings (./transcript.ts). The
// channel itself is joined by <ChannelTap> (components/Transcript.tsx), which
// hands each frame to `ingest`.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStrutClient } from "@strut/kit";
import { bodyOf, mergeLines, speakingIn, speakingNow, toSpeaking, type Line, type Speaking } from "./transcript";
import { toRecordings, unsettled, type Recording } from "./recordings";
import { runToEnd } from "./read";

export interface CallState {
  lines: Line[];
  /** The recording stopped (the store says so, or the channel said `end`). */
  done: boolean;
  from: "stored" | "prompts" | "none" | null;
  speaking: Speaking[];
  /** A line came over the channel since the page opened. */
  live: boolean;
  /** Frames the channel brought, and how many were dropped as already held. */
  frames: number;
  dropped: number;
  error: string | null;
  loading: boolean;
  ingest: (raw: unknown) => void;
  ingestStates: (states: unknown) => void;
}

interface Read {
  lines?: unknown[];
  done?: boolean;
  from?: "stored" | "prompts" | "none";
  last?: number;
}

/** How often the store is read again while the call is not done: often for a call recording now, rarely for an old
 *  one rebuilt from its prompts (which is never marked done). */
const POLL_STORED_MS = 6_000;
const POLL_PROMPTS_MS = 60_000;

/** `simTrim` (deep link `simtrim=<n>`, for a look): the store's line n is held back from the first read and comes as the
 *  live channel would bring it when it is over 8 KB — its artifacts cut to the first — so the next read fills it in. */
export function useCall(job: string | null, opts: { simTrim?: number | null } = {}): CallState {
  const client = useStrutClient();
  const [lines, setLines] = useState<Line[]>([]);
  const [ended, setEnded] = useState(false);
  const [live, setLive] = useState(false);
  const [counts, setCounts] = useState({ frames: 0, dropped: 0 });
  const [states, setStates] = useState<Map<string, Speaking>>(new Map());
  const [now, setNow] = useState(() => Date.now());
  const linesRef = useRef<Line[]>([]);
  linesRef.current = lines;
  // Jamie's lines the live channel brought that no read of the store has returned yet. The channel drops a line's
  // artifacts from the end to fit its 8 KB and the store keeps them all, so the store's reads (the ones that happen
  // anyway) start just before the first of these until they return it; mergeLines fills it in. No read is added.
  const fromStore = useRef(new Set<number>());
  const unconfirmed = useRef(new Set<number>());
  const confirm = (ls: unknown[] | undefined) => {
    for (const raw of ls ?? []) {
      const n = Number((raw as { n?: unknown } | null)?.n);
      if (!Number.isInteger(n)) continue;
      fromStore.current.add(n);
      unconfirmed.current.delete(n);
    }
  };
  const sinceFor = (last: number | undefined) => {
    const lows = [...unconfirmed.current].map((n) => n - 1);
    return last === undefined ? undefined : Math.min(last, ...lows);
  };

  // A new call: start over.
  useEffect(() => {
    fromStore.current = new Set();
    unconfirmed.current = new Set();
    setLines([]);
    setEnded(false);
    setLive(false);
    setCounts({ frames: 0, dropped: 0 });
    setStates(new Map());
  }, [job]);

  const first = useQuery({
    queryKey: ["ic", "transcript", job],
    enabled: !!job,
    queryFn: () => client.run<Read>("stadeum/canvas/transcript", { job }),
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!first.data?.lines) return;
    const trim = opts.simTrim ?? null;
    const all = first.data.lines;
    const kept = trim === null ? all : all.filter((l) => (l as { n?: unknown }).n !== trim);
    confirm(kept);
    setLines((have) => mergeLines(have, kept));
    // The simulated live copy: as the channel sends a line over its limit.
    const held = trim === null ? undefined : (all.find((l) => (l as { n?: unknown }).n === trim) as Record<string, unknown> | undefined);
    if (held) ingest({ ...held, type: "line", ...(Array.isArray(held["artifacts"]) ? { artifacts: (held["artifacts"] as unknown[]).slice(0, 1) } : {}) });
  }, [first.data]);
  const [polled, setPolled] = useState<Read | null>(null);
  useEffect(() => setPolled(null), [job]);
  const from = polled?.from ?? first.data?.from ?? null;
  const done = ended || !!polled?.done || !!first.data?.done;

  // Read the store again from the last line held, while the call goes on.
  useEffect(() => {
    if (!job || !first.data || done) return;
    const every = from === "prompts" || from === "none" ? POLL_PROMPTS_MS : POLL_STORED_MS;
    const t = setInterval(async () => {
      const since = sinceFor(linesRef.current[linesRef.current.length - 1]?.n);
      const r = await client.run<Read>("stadeum/canvas/transcript", { job, ...(since !== undefined && from === "stored" ? { since } : {}) }).catch(() => null);
      if (!r) return;
      setPolled(r);
      confirm(r.lines);
      if (r.lines?.length) setLines((have) => mergeLines(have, r.lines!));
    }, every);
    return () => clearInterval(t);
  }, [job, first.data, done, from]);

  // The recording stopped while a line the channel brought was still unread from the store: read it once, now.
  useEffect(() => {
    if (!job || !done || from !== "stored" || !unconfirmed.current.size) return;
    const since = Math.min(...unconfirmed.current) - 1;
    void client
      .run<Read>("stadeum/canvas/transcript", { job, since })
      .then((r) => {
        confirm(r.lines);
        if (r.lines?.length) setLines((have) => mergeLines(have, r.lines!));
      })
      .catch(() => undefined);
  }, [job, done, from]);

  const ingest = useCallback((raw: unknown) => {
    const b = bodyOf(raw);
    if (!b) return;
    if (b["type"] === "end") return setEnded(true);
    const s = toSpeaking(b);
    if (s) {
      setStates((m) => {
        const was = m.get(s.identity);
        if (was && was.at > s.at) return m;
        const n = new Map(m);
        n.set(s.identity, s);
        return n;
      });
      return;
    }
    if (b["type"] !== "line") return;
    setLive(true);
    if (b["source"] === "jamie" && Number.isInteger(Number(b["n"])) && !fromStore.current.has(Number(b["n"]))) unconfirmed.current.add(Number(b["n"]));
    const dup = linesRef.current.some((l) => l.n === Number(b["n"]));
    setCounts((c) => ({ frames: c.frames + 1, dropped: c.dropped + (dup ? 1 : 0) }));
    setLines((have) => mergeLines(have, [b]));
  }, []);
  const ingestStates = useCallback((all: unknown) => {
    const found = speakingIn(all);
    if (!found.size) return;
    setStates((m) => {
      let changed = false;
      const n = new Map(m);
      for (const [id, s] of found) {
        const was = n.get(id);
        if (was && (was.at > s.at || (was.at === s.at && was.on === s.on))) continue;
        n.set(id, s);
        changed = true;
      }
      return changed ? n : m;
    });
  }, []);

  // A lost `off` turns itself off after 30 s: look again now and then while anyone is on.
  const anyOn = [...states.values()].some((s) => s.on);
  useEffect(() => {
    if (!anyOn) return;
    const t = setInterval(() => setNow(Date.now()), 2_000);
    return () => clearInterval(t);
  }, [anyOn]);
  const speaking = useMemo(() => speakingNow(states.values(), lines, now, done), [states, lines, now, done]);

  return {
    lines,
    done,
    from,
    speaking,
    live,
    frames: counts.frames,
    dropped: counts.dropped,
    error: first.error ? (first.error instanceof Error ? first.error.message : String(first.error)) : null,
    loading: !!job && first.isLoading,
    ingest,
    ingestStates,
  };
}

const CALLS_KEY = ["ic", "calls"] as const;
/** How often the list is read again while a call on it records, or just stopped and waits for its summary. */
const POLL_CALLS_MS = 8_000;

/** The recorded calls here: every `call-…` job, newest first, each with who spoke, how long and its summary
 *  (`stadeum/canvas/calls`: a page's own job/list sees only the app's jobs). */
export function useCalls(enabled: boolean) {
  const client = useStrutClient();
  return useQuery({
    queryKey: CALLS_KEY,
    enabled,
    staleTime: 30_000,
    refetchInterval: (q) => (q.state.data?.some((c) => unsettled(c, Date.now())) ? POLL_CALLS_MS : false),
    queryFn: async (): Promise<Recording[]> => toRecordings((await client.run<{ calls?: unknown[] }>("stadeum/canvas/calls", { limit: 100 })).calls),
  });
}

/** Summarize on a call that has no summary: the `summarize` workflow, as the viewer, followed to its end. `busy`
 *  holds the calls being summarized; `failed` what to say of a call whose last try wrote none. */
export function useSummarize() {
  const client = useStrutClient();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  const run = useCallback(
    async (job: string) => {
      setBusy((b) => new Set(b).add(job));
      setFailed((f) => new Map([...f].filter(([k]) => k !== job)));
      try {
        // The key is the one the server launches under when a recording stops: a summary on its way is joined, not doubled.
        const out = await runToEnd(client, "stadeum/canvas/summarize", { job }, `call-summary:${job}`);
        if (out["summarized"] === false) setFailed((f) => new Map(f).set(job, "Nothing was said on this call."));
        await qc.invalidateQueries({ queryKey: CALLS_KEY });
      } catch (e) {
        setFailed((f) => new Map(f).set(job, `The summary could not be written: ${e instanceof Error ? e.message : String(e)}`));
      } finally {
        setBusy((b) => new Set([...b].filter((k) => k !== job)));
      }
    },
    [client, qc],
  );
  return { busy, failed, run };
}

/** Which action item a hand-over is of: one key per call, person and item. */
export const handKey = (job: string, who: string, item: string): string => `${job}\n${who}\n${item}`;

/** Ask Jamie on a call's action item, the first half: the `hand-over` workflow, as the viewer, marks it started with
 *  the conversation it goes to. The answer is that conversation (or the earlier one, when the viewer had already
 *  handed it over) and whether someone had; null when it failed, and `failed` says why. `busy` holds the items on
 *  their way. */
export function useHandOver() {
  const client = useStrutClient();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  const run = useCallback(
    async (job: string, who: string, item: string, session: string): Promise<{ session?: string; already: boolean } | null> => {
      const key = handKey(job, who, item);
      setBusy((b) => new Set(b).add(key));
      setFailed((f) => new Map([...f].filter(([k]) => k !== key)));
      try {
        const out = await runToEnd(client, "stadeum/canvas/hand-over", { job, who, item, session });
        await qc.invalidateQueries({ queryKey: CALLS_KEY });
        return { ...(typeof out["session"] === "string" ? { session: out["session"] } : {}), already: out["already"] === true };
      } catch (e) {
        setFailed((f) => new Map(f).set(key, `Not sent to Jamie: ${e instanceof Error ? e.message : String(e)}`));
        return null;
      } finally {
        setBusy((b) => new Set([...b].filter((k) => k !== key)));
      }
    },
    [client, qc],
  );
  return { busy, failed, run };
}

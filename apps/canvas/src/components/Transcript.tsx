// The transcript view of a recorded call: one shared stream of what was said,
// bubbles left to right, each with the speaker's name and avatar (initials,
// coloured by identity), chat and Jamie's lines marked, a "speaking…" mark by
// a person's name while their `speaking` state is on. It follows the newest
// line; a drag (or the wheel) stops following, Live returns. A line a card
// cites carries a tag that jumps to the card. A call that is over replays:
// scroll it, or Play it at the call's pace.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useChannel } from "@strut/kit";
import { CorrectionNote, CorrectPopup, LineText, useLingo, type Pick, type Shown } from "./Lingo";
import { cleanWord } from "../lib/lingo";
import { findMentions, indexTopics, type Topic } from "../lib/topics";
import { applyLingo } from "../lib/lingo";
import type { CallState } from "../lib/call";
import { bubblesOf, colourOf, personKey, initials, KIND_WORD, paceOf, simAttachFrames, simFrames, simTurnFrames, type CallRef, type Line, type Speaking } from "../lib/transcript";
import { landedBy, mergeStream } from "../lib/work";
import { BigResult, ResultCard, WorkTag, useCallWork, type SimWorkOpts } from "./Results";

// ---------------------------------------------------------------- the channel

/** Joins `canvas-transcript.<job>` and hands every frame to the call's feed. `sim` plays fixture frames instead of
 *  (as well as) the channel's, so a look can check the merge. */
export function ChannelTap({ job, sim, simTurns = [], simAttach = [], startN, ingest, ingestStates, onAvailable }: { job: string; sim: boolean; simTurns?: string[]; simAttach?: string[]; startN: number | null; ingest: (m: unknown) => void; ingestStates: (s: unknown) => void; onAvailable: (a: boolean) => void }) {
  const ch = useChannel(`canvas-transcript.${job}`, { onMessage: (m: unknown) => ingest(m) }) as unknown as { available?: boolean; states?: unknown; events?: unknown[] };
  useEffect(() => onAvailable(ch?.available !== false), [ch?.available]);
  useEffect(() => {
    if (ch?.states) ingestStates(ch.states);
  }, [ch?.states]);
  // The recent events the channel kept (a page that joins late): lines are merged by n, so a second sight is a no-op.
  const seenEvents = useRef(0);
  useEffect(() => {
    const evs = Array.isArray(ch?.events) ? ch!.events! : [];
    if (evs.length < seenEvents.current) seenEvents.current = 0;
    for (const e of evs.slice(seenEvents.current)) ingest(e);
    seenEvents.current = evs.length;
  }, [ch?.events]);
  // Fixture frames, once the stored lines are in.
  const simmed = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if ((!sim && !simTurns.length && !simAttach.length) || simmed.current || startN === null) return;
    simmed.current = true;
    // `simturn=`: a person asking Jamie and his reply naming each turn, after the fixture frames when both are asked for;
    // `simattach=`: then a reply that attaches those links.
    const turnFrames = simTurnFrames(sim ? startN + 10 : startN, simTurns, Date.now()).map((f) => ({ ...f, delay: f.delay + (sim ? 3_000 : 0), kind: "event" as const }));
    const afterTurns = (sim ? 10 : 0) + 2 * simTurns.length;
    const attachFrames = simAttach.length
      ? simAttachFrames(startN + afterTurns, simAttach, Date.now() + simTurns.length * 4_000).map((f) => ({ ...f, delay: f.delay + (sim ? 3_000 : 0) + simTurns.length * 4_000, kind: "event" as const }))
      : [];
    const frames = [...(sim ? simFrames(startN, Date.now()) : []), ...turnFrames, ...attachFrames];
    // Kept until the page leaves the call: the lines the frames add move `startN`, which must not cancel the rest.
    timers.current = frames.map((f) => setTimeout(() => ingest(f.body), f.delay));
  }, [sim, simTurns.join(","), simAttach.join(","), startN]);
  return null;
}

// ---------------------------------------------------------------- back-links on cards

export interface CallLinks {
  /** The cards that came from a call, by id (a choice said aloud may have two: the option and its choosing). */
  byCard: Map<string, CallRef[]>;
  open: (job: string, n: number) => void;
}
export const CallLinksContext = createContext<CallLinks | null>(null);

/** "From the call": on a card the scribe wrote from a call, a link to its line in the transcript. */
export function FromCall({ id }: { id: string }) {
  const ctx = useContext(CallLinksContext);
  const refs = ctx?.byCard.get(id);
  if (!ctx || !refs?.length) return null;
  return (
    <span className="cv-from">
      {refs.map((r) => (
        <button
          key={`${r.kind}${r.job}`}
          type="button"
          className="cv-from-btn"
          title={`${r.speaker ? `${r.speaker}: ` : ""}${r.quote ? `“${r.quote}”` : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            ctx.open(r.job, r.lines[0]!);
          }}
        >
          {r.kind === "choice" ? "chosen on the call" : "from the call"} ›
        </button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- the view

export function Avatar({ name, id, small }: { name: string; id?: string | undefined; small?: boolean }) {
  return (
    <span className={`tv-av${small ? " tv-av-s" : ""}`} style={{ background: colourOf(id ?? name) }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

// Card geometry (matches .tv-bubble width and .tv-row gap/padding in board.css): a card's place is a pure function of
// its index, so only the cards near the viewport need to be in the DOM; spacers stand in for the rest.
const CARD_W = 300;
const CARD_GAP = 14;
const ROW_PAD = 28;
const STRIDE = CARD_W + CARD_GAP;
const BUFFER = 6; // cards kept rendered either side of the viewport
const hhmm = (at: number) => (at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");

export interface Focus {
  n: number;
  k: number;
}

export function TranscriptView({
  job,
  title,
  call,
  cited,
  following,
  setFollowing,
  focus,
  onOpenCard,
  active,
  onReplay,
  inCall = false,
  topics = [],
  onOpenTopic,
  onDeleteTopic,
  simWork = null,
  probe = null,
}: {
  job: string;
  title: string;
  call: CallState;
  cited: Map<number, CallRef[]>;
  following: boolean;
  setFollowing: (f: boolean) => void;
  focus: Focus | null;
  onOpenCard: (r: CallRef) => void;
  active: boolean;
  inCall?: boolean;
  /** The canvas cards, to link what is said to them; `onOpenTopic` goes to one. */
  topics?: Topic[];
  onOpenTopic?: (t: Topic) => void;
  /** Delete a topic's card from the canvas (undoable from the toast). */
  onDeleteTopic?: (t: Topic) => void;
  onReplay: (r: { playing: boolean; shown: number; speed: number; marked: number | null }) => void;
  /** `simturn=` / `simlive=`: the work of these turns shown as if started by the reply lines the look just played. */
  simWork?: SimWorkOpts | null;
  /** `probe=drag`: the look's debug read also presses and drags on the result controls (see `__transcriptDebug`). */
  probe?: string | null;
}) {
  const stream = useRef<HTMLDivElement>(null);
  const lingo = useLingo();
  const [pick, setPick] = useState<Pick | null>(null);
  const [note, setNote] = useState<Shown | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    setPlaying(false);
    setCursor(null);
  }, [job]);
  const pace = useMemo(() => paceOf(call.lines), [call.lines]);
  const shown: Line[] = cursor === null ? call.lines : call.lines.slice(0, cursor + 1);
  const bubbles = useMemo(() => bubblesOf(shown), [shown]);
  // What Jamie's work from this call delivered: kept apart from the lines (they keep their numbers), merged into the
  // stream by when each result landed. A replay shows a result once it reaches the moment it landed.
  const work = useCallWork(job, call.lines, simWork);
  const replayAt = cursor === null ? null : shown[shown.length - 1]?.at ?? 0;
  const shownResults = useMemo(() => landedBy(work.results, replayAt), [work.results, replayAt]);
  const items = useMemo(() => mergeStream(bubbles, shownResults), [bubbles, shownResults]);
  const [big, setBig] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    setBig(null);
    setFlash(null);
  }, [job]);
  const bigResult = big ? work.results.find((r) => r.key === big) ?? null : null;
  const topicIx = useMemo(() => indexTopics(topics), [topics]);
  // Topic matching is per line and a line never changes once said, so each line is matched once (not every line on
  // every new line); the cache is dropped when the topics or the corrections change.
  const mentionCache = useMemo(() => new Map<number, { text: string; topics: Topic[] }>(), [topicIx, lingo.entries]);
  const mentionsOf = (l: Line): Topic[] => {
    const hit = mentionCache.get(l.n);
    if (hit && hit.text === l.text) return hit.topics;
    const text = applyLingo(l.text, lingo.entries).map((p) => p.text).join("");
    const topics = findMentions(text, topicIx).map((m) => m.topic);
    mentionCache.set(l.n, { text: l.text, topics });
    return topics;
  };
  // The topics said so far (as shown, lingo applied), most mentioned first: the strip under the title.
  const said = useMemo(() => {
    const count = new Map<string, { topic: Topic; n: number }>();
    for (const l of shown) {
      for (const topic of mentionsOf(l)) {
        const c = count.get(topic.id);
        if (c) c.n++;
        else count.set(topic.id, { topic, n: 1 });
      }
    }
    return [...count.values()].sort((a, b) => b.n - a.n);
  }, [shown, mentionCache]);

  // What the call is about, one short line: the summary's title once there is one, else the topics of the latest
  // lines, so it moves on as the talk does. Nothing at all when there is neither.
  const aboutLine = useMemo(() => {
    const t = title.trim();
    if (t && !/^(the call|a call|call notes\b.*)$/i.test(t)) return t.length > 40 ? `${t.slice(0, 39)}…` : t;
    const recent = new Map<string, { title: string; n: number; last: number }>();
    shown.slice(-40).forEach((l, i) => {
      for (const topic of mentionsOf(l)) {
        const c = recent.get(topic.id);
        if (c) (c.n++, (c.last = i));
        else recent.set(topic.id, { title: topic.title, n: 1, last: i });
      }
    });
    const top = [...recent.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, 1).map((c) => (c.title.length > 32 ? `${c.title.slice(0, 31)}…` : c.title));
    return top.length ? top.join(" · ") : "";
  }, [title, shown, mentionCache]);

  // Play: the next line after the gap the call had (shortened past 8 s), at `speed`.
  useEffect(() => {
    if (!playing || cursor === null) return;
    if (cursor >= call.lines.length - 1) {
      setPlaying(false);
      setCursor(null);
      return;
    }
    const gap = Math.max(60, (pace[cursor + 1]! - pace[cursor]!) / speed);
    const t = setTimeout(() => setCursor((c) => (c === null ? null : c + 1)), gap);
    return () => clearTimeout(t);
  }, [playing, cursor, speed, pace, call.lines.length]);
  const play = () => {
    setFollowing(true);
    if (cursor === null || cursor >= call.lines.length - 1) setCursor(0);
    setPlaying(true);
  };

  // The window of cards in the DOM: from where the stream is scrolled to (the tail while following the newest line).
  const [view, setView] = useState({ left: 0, w: 1600 });
  const total = items.length;
  const span = Math.ceil(view.w / STRIDE) + 1;
  let from: number;
  let to: number;
  if (following) {
    to = total;
    from = Math.max(0, total - span - BUFFER);
  } else {
    from = Math.max(0, Math.floor((view.left - ROW_PAD) / STRIDE) - BUFFER);
    to = Math.min(total, Math.ceil((view.left + view.w - ROW_PAD) / STRIDE) + BUFFER);
  }
  from = Math.min(from, total);
  to = Math.max(from, Math.min(to, total));
  const syncView = () => {
    const s = stream.current;
    if (!s) return;
    const left = s.scrollLeft;
    const w = s.clientWidth || 1600;
    setView((v) => (Math.floor(v.left / (STRIDE / 2)) === Math.floor(left / (STRIDE / 2)) && v.w === w ? v : { left, w }));
  };
  useEffect(() => {
    const s = stream.current;
    if (!s) return;
    syncView();
    const ro = new ResizeObserver(syncView);
    ro.observe(s);
    return () => ro.disconnect();
  }, []);
  // Follow the newest line.
  useLayoutEffect(() => {
    const s = stream.current;
    if (!s || !following) return;
    s.scrollLeft = s.scrollWidth;
    syncView();
  }, [following, shown.length, call.speaking.length, items.length]);

  // A line to show (a card's back-link, or `line=` in the link): brought to the middle and marked.
  const [marked, setMarked] = useState<number | null>(null);
  // A line to bring to the middle: a card's back-link or `line=` (`focus`), or a result's own back-link to Jamie's line.
  const [lineJump, setLineJump] = useState<Focus | null>(null);
  const goLine = (n: number) => {
    const s = stream.current;
    // The card is found by index in the whole stream (it may not be in the DOM): its place is index × stride.
    const idx = mergeStream(bubblesOf(call.lines), work.results).findIndex((it) => it.type === "bubble" && it.bubble.lines.some((l) => l.n === n));
    if (!s || idx < 0) return;
    setFollowing(false);
    setPlaying(false);
    setCursor(null);
    s.scrollLeft = Math.max(0, ROW_PAD + idx * STRIDE - s.clientWidth / 2 + CARD_W / 2);
    syncView();
    setMarked(n);
  };
  useLayoutEffect(() => {
    if (focus) goLine(focus.n);
  }, [focus?.k, call.lines.length > 0]);
  useLayoutEffect(() => {
    if (lineJump) goLine(lineJump.n);
  }, [lineJump?.k]);
  // A result to bring to the middle (Jamie's line's "Done →"), lit for a moment.
  const jumps = useRef<Array<{ key: string; idx: number }>>([]);
  const goResult = (key: string) => {
    const s = stream.current;
    const idx = items.findIndex((it) => it.type === "result" && it.result.key === key);
    jumps.current = [...jumps.current.slice(-4), { key, idx }];
    if (!s || idx < 0) return;
    setFollowing(false);
    s.scrollLeft = Math.max(0, ROW_PAD + idx * STRIDE - s.clientWidth / 2 + CARD_W / 2);
    syncView();
    setFlash(key);
  };
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 2_400);
    return () => clearTimeout(t);
  }, [flash]);
  // The marked line lands flush at the top of its card. The card is only in the DOM once the horizontal jump has put it in
  // the window (and a freshly mounted card starts scrolled to 0), so this runs after that render, from measured positions (the first line keeps its header in view).
  useLayoutEffect(() => {
    if (marked === null) return;
    const s = stream.current;
    const p = s?.querySelector<HTMLElement>(`p[data-n="${marked}"]`);
    const card = p?.closest<HTMLElement>(".tv-bubble");
    if (!p || !card) return;
    const first = p === card.querySelector("p");
    card.scrollTop = first ? 0 : card.scrollTop + p.getBoundingClientRect().top - card.getBoundingClientRect().top - card.clientTop;
  }, [marked, from, to]);
  // The mark stays until the view follows the newest line again.
  useEffect(() => {
    if (following) setMarked(null);
  }, [following]);
  useEffect(() => onReplay({ playing, shown: shown.length, speed, marked }), [playing, shown.length, speed, marked]);

  // A drag moves along the stream and stops following; so does the wheel.
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A press on a control or on a result's content (the player's slider, a pull request's buttons, a screenshot) is
    // that content's: it never drags the stream.
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, [role=slider], .tv-result-body")) return;
    const s = stream.current;
    if (!s) return;
    const g = { x: e.clientX, left: s.scrollLeft, moved: false };
    const move = (ev: PointerEvent) => {
      if (!g.moved && Math.abs(ev.clientX - g.x) < 4) return;
      if (!g.moved) {
        g.moved = true;
        setFollowing(false);
        s.classList.add("tv-drag");
      }
      s.scrollLeft = g.left - (ev.clientX - g.x);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      s.classList.remove("tv-drag");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Panning away by any means (touch, scrollbar, keys) stops following; Live (or reaching the end) resumes.
  const onScroll = () => {
    const s = stream.current;
    if (!s) return;
    syncView();
    if (!following) return;
    if (s.scrollWidth - s.scrollLeft - s.clientWidth > 48) setFollowing(false);
  };
  useEffect(() => {
    const s = stream.current;
    if (!s) return;
    const onWheel = (e: WheelEvent) => {
      // Inside a card that can scroll vertically, a mostly vertical wheel scrolls the card, not the stream.
      const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".tv-bubble");
      if (b && Math.abs(e.deltaY) > Math.abs(e.deltaX) && b.scrollHeight > b.clientHeight + 1) {
        const atTop = b.scrollTop <= 0 && e.deltaY < 0;
        const atEnd = b.scrollTop + b.clientHeight >= b.scrollHeight - 1 && e.deltaY > 0;
        if (!atTop && !atEnd) {
          e.stopPropagation();
          setFollowing(false);
          return;
        }
      }
      e.preventDefault();
      setFollowing(false);
      s.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    };
    s.addEventListener("wheel", onWheel, { passive: false });
    return () => s.removeEventListener("wheel", onWheel);
  }, []);

  // What a look can check that the text cannot say: the results and their places, the labels, and (`probe=drag`) whether
  // a press and drag on a result's controls pans the stream — it must not; a press on a line still does. Set in the
  // commit (a layout effect), so a read right after a click sees the state the click made.
  useLayoutEffect(() => {
    const w = window as unknown as { __transcriptDebug?: () => unknown };
    w.__transcriptDebug = () => {
      const s = stream.current;
      const drag = (sel: string) => {
        const el = document.querySelector<HTMLElement>(sel);
        if (!s || !el) return { sel, found: false };
        const box = el.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const before = s.scrollLeft;
        const opts = { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, buttons: 1, clientY: y };
        el.dispatchEvent(new PointerEvent("pointerdown", { ...opts, clientX: x }));
        for (const dx of [20, 80, 160]) window.dispatchEvent(new PointerEvent("pointermove", { ...opts, clientX: x + dx }));
        window.dispatchEvent(new PointerEvent("pointerup", { ...opts, clientX: x + 160, buttons: 0 }));
        const after = s.scrollLeft;
        s.scrollLeft = before;
        return { sel, found: true, panned: Math.round(before - after) };
      };
      return {
        items: items.map((it) => (it.type === "result" ? `result:${it.result.artifact.kind}` : `bubble:${it.bubble.lines[0]!.n}`)),
        window: [from, to],
        results: work.results.map((r) => ({ key: r.key, kind: r.artifact.kind, at: new Date(r.at).toISOString(), live: r.live?.frames ?? null, turn: r.turn, ...(r.attached ? { attached: true, line: r.line, run: r.runId || null, manifest: r.manifest ?? null } : {}) })),
        shownResults: shownResults.length,
        work: work.work.map((x) => ({ job: x.job, turn: x.turn, state: x.state, artifacts: x.artifacts.length })),
        labels: [
          ...[...work.replyLine.entries()].map(([turn, n]) => ({ line: n, label: work.label(turn, shownResults, n)?.text ?? null })),
          ...call.lines.filter((l) => l.source === "jamie" && !l.turn && l.artifacts?.length).map((l) => ({ line: l.n, label: work.label(null, shownResults, l.n)?.text ?? null })),
        ],
        big,
        flash,
        jumps: jumps.current,
        replay: { cursor, playing, shown: shown.length, shownResults: shownResults.map((r) => r.artifact.kind) },
        marked,
        following,
        ...(probe === "drag"
          ? {
              drag: [
                drag(".tv-big input[type=range]"),
                drag(".tv-big [data-testid=walkthrough] img"),
                drag(".tv-result input[type=range]"),
                drag(".tv-result .tv-result-body"),
                drag(".tv-bubble:not(.tv-result) p"),
              ],
            }
          : {}),
      };
    };
    return () => {
      delete w.__transcriptDebug;
    };
  });

  // Everyone in the call so far, one pill each however often they joined: by actor id, else identity, else name.
  const people = useMemo(() => {
    const m = new Map<string, { name: string; id?: string; source: Line["source"]; ids: Set<string> }>();
    for (const l of call.lines) {
      const k = personKey(l);
      const p = m.get(k);
      if (p) {
        if (l.identity) p.ids.add(l.identity);
      } else m.set(k, { name: l.speaker, ...(l.identity ? { id: l.identity } : {}), source: l.source, ids: new Set(l.identity ? [l.identity] : []) });
    }
    const byIdentity = new Map<string, string>();
    for (const l of call.lines) if (l.identity) byIdentity.set(l.identity, personKey(l));
    for (const s of call.speaking) {
      const k = byIdentity.get(s.identity) ?? personKey({ identity: s.identity, speaker: s.speaker, source: "voice" });
      const p = m.get(k);
      if (p) p.ids.add(s.identity);
      else m.set(k, { name: s.speaker, id: s.identity, source: "voice", ids: new Set([s.identity]) });
    }
    return [...m.entries()];
  }, [call.lines, call.speaking]);
  const [topicsOpen, setTopicsOpen] = useState(false);
  const talking = new Set(call.speaking.map((s) => s.identity));
  const live = !call.done && (call.live || call.from === "stored");

  return (
    <div className={`tv${active ? "" : " tv-inactive"}${bigResult ? " tv-bigopen" : ""}`} data-testid="transcript">
      {work.feeds}
      <header className="tv-head">
        <div className="tv-bar">
        {aboutLine && <h2 className="tv-about" data-testid="transcript-about">{aboutLine}</h2>}
        <ul className="tv-people" aria-label="People in the call">
          {people.map(([k, p]) => (
            <li key={k} title={p.name} className={[...p.ids].some((i) => talking.has(i)) ? "tv-talking" : ""}>
              <Avatar name={p.name} id={p.id} small />
              {[...p.ids].some((i) => talking.has(i)) && <span>{p.name}</span>}
              {p.source === "jamie" && <em className="tv-tag tv-tag-jamie">Jamie</em>}
              {[...p.ids].some((i) => talking.has(i)) && <em className="tv-speaking">speaking…</em>}
            </li>
          ))}
        </ul>
        </div>
      </header>

      {(said.length > 0 || bigResult) && (
        <div className={`tv-topics-wrap${bigResult ? " tv-has-big" : ""}`}>
          {said.length > 0 && (
          <button type="button" className="tv-topics-toggle" aria-expanded={topicsOpen} data-testid="transcript-topics-toggle" onClick={() => setTopicsOpen((o) => !o)}>
            <svg className={`tv-chev${topicsOpen ? " tv-chev-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> Call topics <small>{said.length}</small>
          </button>
          )}
          {said.length > 0 && topicsOpen && (
            <ul className="tv-topics" aria-label="Topics from the canvas in this call" data-testid="transcript-topics">
              {said.slice(0, 12).map(({ topic, n }) => (
                <li key={topic.id} className="tv-topic-item" onContextMenu={(e) => { if (!onDeleteTopic) return; e.preventDefault(); onDeleteTopic(topic); }}>
                  <button type="button" className="tv-topic-chip" title={`Open “${topic.title}” on the canvas (right-click to delete)`} onClick={() => onOpenTopic?.(topic)}>
                    {topic.title}
                    {n > 1 && <small>{n}</small>}
                  </button>
                  {onDeleteTopic && (
                    <button type="button" className="tv-topic-x" aria-label={`Delete topic ${topic.title}`} title="Delete this topic" onClick={() => onDeleteTopic(topic)}>
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {bigResult && (
            <BigResult
              key={bigResult.key}
              r={bigResult}
              line={bigResult.line ?? work.replyLine.get(bigResult.turn)}
              onClose={() => setBig(null)}
              onLine={() => {
                const n = bigResult.line ?? work.replyLine.get(bigResult.turn);
                if (n !== undefined) setLineJump({ n, k: Date.now() });
              }}
              onCard={() => goResult(bigResult.key)}
            />
          )}
        </div>
      )}
      <div className="tv-stream" ref={stream} onPointerDown={onDown} onScroll={onScroll}>
        <div className="tv-row">
          {call.loading && <p className="tv-empty">Reading the transcript…</p>}
          {!call.loading && call.error && <p className="tv-empty">The transcript could not be read: {call.error}</p>}
          {!call.loading && !call.error && !call.lines.length && <p className="tv-empty">Nothing said yet. Each sentence shows here once it is finished.</p>}
          {from > 0 && <div aria-hidden="true" className="tv-spacer" style={{ width: from * STRIDE - CARD_GAP }} />}
          {items.slice(from, to).map((it) => {
            if (it.type === "result") {
              const r = it.result;
              const n = r.line ?? work.replyLine.get(r.turn);
              return (
                <ResultCard
                  key={it.key}
                  r={r}
                  line={n}
                  flash={flash === r.key}
                  open={big === r.key}
                  onOpen={() => setBig(r.key)}
                  onLine={() => n !== undefined && setLineJump({ n, k: Date.now() })}
                />
              );
            }
            const b = it.bubble;
            return (
            <article key={b.key} className={`tv-bubble tv-src-${b.source}`} style={{ ["--who" as string]: colourOf(b.identity ?? b.speaker) }}>
              <header>
                <Avatar name={b.speaker} id={b.identity} />
                <b>{b.speaker}</b>
                {b.source === "chat" && <em className="tv-tag">chat</em>}
                {b.source === "jamie" && <em className="tv-tag tv-tag-jamie">Jamie</em>}
                {talking.has(b.identity ?? "") && b === bubbles[bubbles.length - 1] && <em className="tv-speaking">speaking…</em>}
                <time>{hhmm(b.lines[0]!.at)}</time>
              </header>
              {b.lines.map((l) => (
                <p key={l.n} data-n={l.n} className={marked === l.n ? "tv-marked" : ""}>
                                    {lingo.available ? (
                    <LineText
                      text={l.text}
                      entries={lingo.entries}
                      topics={topicIx}
                      onTopic={onOpenTopic}
                      onPick={(heard, ev) => (setNote(null), setPick({ x: ev.clientX, y: ev.clientY, heard: cleanWord(heard) || heard }))}
                      onShow={(entry, heard, ev) => (setPick(null), setNote({ x: ev.clientX, y: ev.clientY, entry, heard }))}
                    />
                  ) : (
                    <LineText text={l.text} entries={[]} topics={topicIx} onTopic={onOpenTopic} onPick={() => {}} onShow={() => {}} />
                  )}
                  {(cited.get(l.n) ?? []).map((r) => (
                    <button key={`${r.id}${r.kind}`} type="button" className="tv-cite" title={r.title} onClick={() => onOpenCard(r)}>
                      → {KIND_WORD[r.kind]}: {r.title.length > 42 ? `${r.title.slice(0, 42)}…` : r.title}
                    </button>
                  ))}
                  {l.source === "jamie" && (l.turn ? work.replyLine.get(l.turn) === l.n : !!l.artifacts?.length && !(l.job && work.work.some((w) => w.job === l.job))) && (() => {
                    const label = work.label(l.turn ?? null, shownResults, l.n);
                    return label ? <WorkTag label={label} onJump={goResult} /> : null;
                  })()}
                </p>
              ))}
            </article>
            );
          })}
          {to < total && <div aria-hidden="true" className="tv-spacer" style={{ width: (total - to) * STRIDE - CARD_GAP }} />}
          {cursor === null &&
            call.speaking
              .filter((s) => !bubbles.length || bubbles[bubbles.length - 1]!.identity !== s.identity)
              .map((s: Speaking) => (
                <article key={`speaking-${s.identity}`} className="tv-bubble tv-ghost" style={{ ["--who" as string]: colourOf(s.identity) }}>
                  <header>
                    <Avatar name={s.speaker} id={s.identity} />
                    <b>{s.speaker}</b>
                    <em className="tv-speaking">speaking…</em>
                  </header>
                  <p className="tv-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </p>
                </article>
              ))}
        </div>
      </div>

      {pick && <CorrectPopup pick={pick} onClose={() => setPick(null)} onSave={lingo.add} />}
      {note && <CorrectionNote shown={note} onClose={() => setNote(null)} onRemove={lingo.remove} />}
      <footer className="tv-foot">
        {!following && (
          <button type="button" className="sb-btn tv-live" onClick={() => setFollowing(true)}>
            {cursor !== null ? "Back to the replay" : "Latest"} <span aria-hidden="true">→</span>
          </button>
        )}
        {call.lines.length > 1 && !inCall && (
          <span className="tv-replay">
            {playing ? (
              <button type="button" className="sb-btn" onClick={() => setPlaying(false)}>
                Pause
              </button>
            ) : (
              <button type="button" className="sb-btn" onClick={play}>
                {cursor === null ? "Play the call" : "Play on"}
              </button>
            )}
            {cursor !== null && (
              <>
                <span className="tv-count">
                  {cursor + 1} of {call.lines.length}
                </span>
                <button type="button" className="sb-btn" onClick={() => (setPlaying(false), setCursor(null))}>
                  Show all
                </button>
              </>
            )}
            <span className="sb-seg" role="group" aria-label="Replay speed">
              {[1, 4, 16].map((x) => (
                <button key={x} type="button" className="sb-btn" aria-pressed={speed === x} onClick={() => setSpeed(x)}>
                  {x}×
                </button>
              ))}
            </span>
          </span>
        )}
      </footer>
    </div>
  );
}

// Right-click a word in the transcript to correct it: a small popup (heard, should be) that, on save, adds the pair
// to this server's vocabulary, the one dictation uses (strut's `dictation/add`: the word, and how it was heard). The
// corrections are read from the same vocabulary (`memory/lexicon`) and applied to every line, now and on later
// calls. Click a corrected word to see what was heard, and to remove the correction (`dictation/remove`); the Calls
// page lists them all (<LingoList>). A server that keeps no vocabulary has none of this: `available` is false and
// the transcript is plain text.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStrutClient } from "@strut/kit";
import { toast } from "sonner";
import { applyLingo, listed, toEntries, type LingoEntry } from "../lib/lingo";
import { findMentions, type Topic, type TopicIndex } from "../lib/topics";

const KEY = ["ic", "lingo"];
interface Vocabulary {
  available: boolean;
  entries: LingoEntry[];
}
const NONE: Vocabulary = { available: false, entries: [] };

/** The vocabulary's corrections; `add` saves one (shown at once, with Undo), `remove` takes one out (with Undo). */
export function useLingo() {
  const client = useStrutClient();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    staleTime: 15_000,
    refetchInterval: 30_000, // new corrections reach a call in progress
    retry: false,
    queryFn: async (): Promise<Vocabulary> => {
      try {
        const r = await client.run("memory/lexicon", {});
        return typeof r === "string" ? NONE : { available: true, entries: toEntries(r) };
      } catch {
        return NONE; // this server keeps no vocabulary
      }
    },
  });
  const { available, entries } = q.data ?? NONE;
  const undo = async (ids: string[]) => {
    try {
      await client.run("dictation/undo", { undo: ids });
    } catch (err) {
      toast.error(`Could not undo the correction: ${err instanceof Error ? err.message : String(err)}`);
    }
    void qc.invalidateQueries({ queryKey: KEY });
  };
  const add = async (e: LingoEntry): Promise<boolean> => {
    const prev = qc.getQueryData<Vocabulary>(KEY) ?? NONE;
    qc.setQueryData<Vocabulary>(KEY, { ...prev, entries: [...prev.entries.filter((x) => x.heard.toLowerCase() !== e.heard.toLowerCase()), e] });
    try {
      const r = await client.run<{ undo?: unknown } | string>("dictation/add", { written: e.corrected, heard: e.heard });
      if (typeof r === "string") throw new Error(r);
      const ids = Array.isArray(r?.undo) ? r.undo.map(String) : [];
      // Long enough to read and reach Undo: a correction applies to every line of every call.
      toast.success(`Lingo: “${e.heard}” → “${e.corrected}”`, ids.length ? { duration: 12_000, action: { label: "Undo", onClick: () => void undo(ids) } } : undefined);
      void qc.invalidateQueries({ queryKey: KEY });
      return true;
    } catch (err) {
      qc.setQueryData(KEY, prev);
      toast.error(`Could not save the correction: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };
  const remove = async (e: LingoEntry): Promise<boolean> => {
    if (!e.id) return false;
    const prev = qc.getQueryData<Vocabulary>(KEY) ?? NONE;
    qc.setQueryData<Vocabulary>(KEY, { ...prev, entries: prev.entries.filter((x) => x.id !== e.id) });
    try {
      const r = await client.run("dictation/remove", { ref_id: e.id });
      if (typeof r === "string") throw new Error(r);
      toast.success(`Removed: “${e.heard}” → “${e.corrected}”`, { duration: 12_000, action: { label: "Undo", onClick: () => void add({ heard: e.heard, corrected: e.corrected }) } });
      void qc.invalidateQueries({ queryKey: KEY });
      return true;
    } catch (err) {
      qc.setQueryData(KEY, prev);
      toast.error(`Could not remove the correction: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };
  return { available, entries, add, remove };
}

export interface Pick {
  x: number;
  y: number;
  heard: string;
}

export function CorrectPopup({ pick, onSave, onClose }: { pick: Pick; onSave: (e: LingoEntry) => Promise<boolean>; onClose: () => void }) {
  const [heard, setHeard] = useState(pick.heard);
  const [fixed, setFixed] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const d = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("keydown", k);
    window.addEventListener("pointerdown", d);
    return () => (window.removeEventListener("keydown", k), window.removeEventListener("pointerdown", d));
  }, []);
  const ok = heard.trim() && fixed.trim() && heard.trim() !== fixed.trim();
  const left = Math.max(8, Math.min(pick.x, window.innerWidth - 300));
  const top = Math.max(8, Math.min(pick.y, window.innerHeight - 200));
  return (
    <form
      ref={ref}
      className="lg-pop"
      style={{ left, top }}
      data-testid="lingo-popup"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ok || busy) return;
        setBusy(true);
        const done = await onSave({ heard: heard.trim(), corrected: fixed.trim() });
        setBusy(false);
        if (done) onClose();
      }}
    >
      <h4>Correct the transcript</h4>
      <label>
        Heard
        <input value={heard} onChange={(e) => setHeard(e.target.value)} aria-label="Heard word" />
      </label>
      <label>
        Should be
        <input ref={input} value={fixed} onChange={(e) => setFixed(e.target.value)} aria-label="Corrected word" placeholder="the right word" />
      </label>
      <div className="lg-row">
        <button type="button" className="sb-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="sb-btn" disabled={!ok || busy}>
          {busy ? "Saving…" : "Save as Lingo"}
        </button>
      </div>
    </form>
  );
}

/** A corrected word someone clicked: where, the correction, and the words as they were heard on that line. */
export interface Shown {
  x: number;
  y: number;
  entry: LingoEntry;
  heard: string;
}

/** What a corrected word was heard as, with Remove. */
export function CorrectionNote({ shown, onRemove, onClose }: { shown: Shown; onRemove: (e: LingoEntry) => Promise<boolean>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const d = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("keydown", k);
    window.addEventListener("pointerdown", d);
    return () => (window.removeEventListener("keydown", k), window.removeEventListener("pointerdown", d));
  }, []);
  const left = Math.max(8, Math.min(shown.x, window.innerWidth - 300));
  const top = Math.max(8, Math.min(shown.y + 14, window.innerHeight - 150));
  return (
    <div ref={ref} className="lg-pop lg-note" style={{ left, top }} role="dialog" aria-label="Lingo" data-testid="lingo-note">
      <h4>{shown.entry.corrected}</h4>
      <span className="lg-was">Heard “{shown.heard}”</span>
      <div className="lg-row">
        <button type="button" className="sb-btn" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="sb-btn"
          disabled={!shown.entry.id || busy}
          onClick={async () => {
            setBusy(true);
            const done = await onRemove(shown.entry);
            setBusy(false);
            if (done) onClose();
          }}
        >
          {busy ? "Removing…" : "Remove"}
        </button>
      </div>
    </div>
  );
}

/** Every correction, by word, each with Remove: the Calls page's list. Nothing on a server with no vocabulary. */
export function LingoList() {
  const lingo = useLingo();
  if (!lingo.available) return null;
  const all = listed(lingo.entries);
  return (
    <section className="lg-list" aria-label="Lingo" data-testid="lingo-list">
      <h3>Lingo{all.length ? ` · ${all.length}` : ""}</h3>
      {!all.length && <p className="lg-none">No words yet.</p>}
      <ul>
        {all.map((e) => (
          <li key={e.id ?? `${e.heard}>${e.corrected}`}>
            <span>
              <b>{e.corrected}</b>
              <small>heard “{e.heard}”</small>
            </span>
            <button type="button" className="sb-btn sb-quietbtn" disabled={!e.id} onClick={() => void lingo.remove(e)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A line's text with the corrections applied: each replaced word struck through beside the right word on light
 *  yellow, and the words that name a canvas card linked to it. Right-click anywhere in it to correct the word (or the
 *  selection) there, click a corrected word to see what was heard. */
export function LineText({
  text,
  entries,
  topics,
  onTopic,
  onPick,
  onShow,
}: {
  text: string;
  entries: readonly LingoEntry[];
  topics?: TopicIndex | undefined;
  onTopic?: ((t: Topic) => void) | undefined;
  onPick: (heard: string, e: { clientX: number; clientY: number }) => void;
  onShow: (entry: LingoEntry, heard: string, e: { clientX: number; clientY: number }) => void;
}) {
  const pieces = useMemo(() => applyLingo(text, entries), [text, entries]);
  // Topics are found in the text as shown (corrections in), then cut along the pieces.
  const mentions = useMemo(() => (topics ? findMentions(pieces.map((p) => p.text).join(""), topics) : []), [pieces, topics]);
  const topicAt = (a: number, b: number) => mentions.find((m) => a < m.end && b > m.start)?.topic;
  const wrap = (t: Topic | undefined, key: string, kids: ReactNode) =>
    t ? (
      <span key={key} className="tv-topic" data-topic={t.id} role="link" tabIndex={0} title={`On the canvas: ${t.title}`} onClick={(e) => (e.stopPropagation(), onTopic?.(t))} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onTopic?.(t))}>
        {kids}
      </span>
    ) : (
      <span key={key}>{kids}</span>
    );
  const words = (s: string, base: number, offset: number) => {
    let at = offset;
    return s.split(/(\s+)/).map((w, i) => {
      const a = at;
      at += w.length;
      if (/^\s*$/.test(w)) return w;
      return wrap(
        topicAt(a, a + w.length),
        `${base}-${i}`,
        <span className="lg-w" data-word={w}>
          {w}
        </span>,
      );
    });
  };
  let offset = 0;
  return (
    <span
      className="lg-line"
      onContextMenu={(e) => {
        const el = (e.target as HTMLElement).closest<HTMLElement>("[data-word],[data-fixed]");
        if (!el) return;
        e.preventDefault();
        const sel = window.getSelection()?.toString().trim() ?? "";
        const fixedFrom = el.dataset["fixed"];
        onPick(sel && sel.length < 60 && el.closest(".lg-line")?.contains(window.getSelection()?.anchorNode ?? null) ? sel : (fixedFrom ?? el.dataset["word"] ?? ""), e);
      }}
    >
      {pieces.map((p, i) => {
        const start = offset;
        offset += p.text.length;
        if (!p.fixed) return <span key={i}>{words(p.text, i, start)}</span>;
        const show = (e: { clientX: number; clientY: number }) => onShow(p.fixed!, p.heard ?? p.fixed!.heard, e);
        return wrap(
          topicAt(start, offset),
          String(i),
          <span
            className="lg-fix"
            data-fixed={p.heard}
            role="button"
            tabIndex={0}
            title={`Lingo: heard “${p.heard}”, written “${p.text}”`}
            onClick={(e) => (e.stopPropagation(), show(e))}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              show({ clientX: r.left, clientY: r.bottom });
            }}
          >
            <ins className="lg-fixed">{p.text}</ins>
          </span>,
        );
      })}
    </span>
  );
}

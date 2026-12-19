// The brainstorm tree, drawn on the canvas itself: each question hangs off the
// milestone or feature it is about, an opened question's options branch off
// it — the chosen one marked, the ones passed over dimmed, the questions a
// choice leads to hanging under it — so the decisions read as a tree. Every
// change is one `ops` run, as in the rest of the canvas.
import { useContext, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
type Sty = { n: TNode; style: CSSProperties };
import { dismissQuestionRequest, minimizeOptionRequest, reviveOptionRequest, undismissQuestionRequest, type Brainstorms } from "../lib/brainstorm";
import { displayActor } from "../lib/author";
import { goalOf, type Plan } from "../lib/plan";
import type { ThinkLayout, TNode } from "../lib/thinktree";
import { Editable, type Act } from "./Details";
import { AuthorDirectory, Byline } from "./Byline";
import { Pips } from "./Brainstorm";
import { FromCall } from "./Transcript";

const STATE_WORD = { idle: "Not started", prog: "In progress", done: "Done", block: "Blocked" } as const;

interface Props {
  t: ThinkLayout;
  plan: Plan;
  b: Brainstorms;
  expanded: ReadonlySet<string>;
  folded: ReadonlySet<string>;
  picked: string | null;
  act: Act;
  onToggleAsk: (id: string) => void;
  onToggleFold: (id: string) => void;
  onAsk: (id: string, text: string) => void;
  onSizes: (sizes: Record<string, number>) => void;
  /** Go to a card (or question) on the canvas, remembering where we were. */
  onGo?: (id: string) => void;
}

/** An elbow from the right of one node to the left of another: siblings share one trunk, as in an outline. */
function link(a: TNode, b: TNode): string {
  const x1 = a.x + a.w;
  const y1 = a.y + Math.min(a.h / 2, 30);
  const x2 = b.x;
  const y2 = b.y + Math.min(b.h / 2, 30);
  const m = x1 + Math.min(28, (x2 - x1) / 2);
  const r = Math.min(10, Math.abs(y2 - y1) / 2);
  if (r < 1) return `M${x1},${y1} H${x2}`;
  const s = y2 > y1 ? 1 : -1;
  return `M${x1},${y1} H${m - r} Q${m},${y1} ${m},${y1 + s * r} V${y2 - s * r} Q${m},${y2} ${m + r},${y2} H${x2}`;
}

export function ThinkTree(p: Props) {
  const { t } = p;
  const root = useRef<HTMLDivElement>(null);
  // Measure what drew, so the next layout stacks by real heights.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const next: Record<string, number> = {};
    let changed = false;
    for (const n of el.querySelectorAll<HTMLElement>("[data-tnode]")) {
      const id = n.dataset["tnode"]!;
      const h = n.offsetHeight;
      if (h && Math.abs((t.nodes[id]?.h ?? 0) - h) > 1) {
        next[id] = h;
        changed = true;
      }
    }
    if (changed) p.onSizes(next);
  });
  return (
    <div ref={root} className="bt">
      <svg className="sb-roads bt-links" aria-hidden="true">
        {t.edges.map((e) => {
          const a = t.nodes[e.from];
          const c = t.nodes[e.to];
          return a && c ? <path key={`${e.from}>${e.to}`} className={`bt-l-${e.kind}`} d={link(a, c)} /> : null;
        })}
      </svg>
      {t.order.map((id) => {
        const n = t.nodes[id]!;
        const style = { left: n.x, top: n.y, width: n.w };
        if (n.kind === "ask") return <AskNode key={id} n={n} style={style} {...p} />;
        if (n.kind === "option") return <OptionNode key={id} n={n} style={style} {...p} />;
        return <PlanNode key={id} n={n} style={style} {...p} />;
      })}
    </div>
  );
}

function Tallies({ open, decided }: { open: number; decided: number }) {
  return (
    <span className="bt-tally">
      {open > 0 && <b className="bt-chip bt-chip-open">{open} open</b>}
      {decided > 0 && <b className="bt-chip bt-chip-done">{decided} decided</b>}
      {!open && !decided && <span className="bt-none">no questions</span>}
    </span>
  );
}

function PlanNode({ n, style, plan, t, folded, onToggleFold }: Props & Sty) {
  const c = plan.cards[n.id];
  if (!c) return null;
  const tl = t.tally[n.id] ?? { open: 0, decided: 0 };
  const total = tl.open + tl.decided;
  const isFolded = folded.has(n.id);
  if (n.kind === "goal") {
    return (
      <div data-tnode={n.id} data-id={n.id} className="sb-card sb-goal bt-node bt-goal" style={style}>
        <span className="sb-meta">Initiative · brainstorm · {total} question{total === 1 ? "" : "s"}</span>
        <span className="sb-title">{c.title}</span>
        <Tallies {...tl} />
      </div>
    );
  }
  const word = n.kind === "group" ? "Milestone" : "Feature";
  return (
    <button
      type="button"
      data-tnode={n.id}
      data-id={n.id}
      className={`bt-node bt-plan bt-${n.kind} sb-s-${c.state}${total ? "" : " bt-empty"}`}
      style={style}
      aria-expanded={total ? !isFolded : undefined}
      onClick={() => total && onToggleFold(n.id)}
      title={total ? (isFolded ? "Show its questions" : "Fold its questions away") : "No questions about it yet"}
    >
      <span className="sb-meta">
        <i className={`sb-dot sb-s-${c.state}`} />
        {word} · {STATE_WORD[c.state]}
      </span>
      <span className="sb-title">{c.title}</span>
      <span className="bt-row">
        <Tallies {...tl} />
        {total > 0 && <span className="bt-fold">{isFolded ? `▸ show ${total}` : "▾"}</span>}
      </span>
    </button>
  );
}

/** "4 options", "2 questions", "4 options, 2 questions". */
const under = (options: number, subs: number) =>
  [options ? `${options} option${options === 1 ? "" : "s"}` : "", subs ? `${subs} question${subs === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");

function AskNode({ n, style, b, plan, picked, expanded, act, onToggleAsk, onAsk, onGo }: Props & Sty) {
  const q = b.asks[n.id]!;
  const dir = useContext(AuthorDirectory);
  const open = expanded.has(n.id);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const chosen = q.options.map((c) => b.choices[c]).find((c) => c?.state === "chosen");
  const follow = q.follows;
  const note = q.hand && !q.options.length;
  if (q.dismissed) {
    const dismissedByName = q.dismissedBy === "You" ? "You" : displayActor(q.dismissedBy ?? undefined, dir);
    return (
      <div data-tnode={n.id} data-id={n.id} data-dismissed="true" className="bt-node bt-ask bs-ask-dismissed" style={style}>
        <strong className={q.hand ? "ic-hand" : ""}>
          {q.label ? <b className="ic-letter">{q.label}</b> : null}
          {q.text}
        </strong>
        <span className="bt-row">
          <small className="bt-state">{dismissedByName ? `Dismissed by ${dismissedByName}` : "Dismissed"}</small>
          <button type="button" className="sb-btn sb-small bs-undo-btn" onClick={() => void act(undismissQuestionRequest(q.id), "Restoring decision")}>
            Undo
          </button>
        </span>
      </div>
    );
  }
  return (
    <div data-tnode={n.id} data-id={n.id} className={`bt-node bt-ask ${q.open ? "bt-open" : "bt-decided"}${follow ? " bt-follow" : ""}${q.hand ? " ic-person" : ""}${picked === n.id ? " sb-on" : ""}`} style={style}>
      <button type="button" className="bt-head" aria-expanded={open} onClick={() => onToggleAsk(n.id)}>
        <span className="sb-meta">
          <i className={`bt-flag ${q.open ? "bt-flag-open" : "bt-flag-done"}`} />
          {follow ? "Follow-up · " : note ? "Note · " : "Question · "}
          {q.open ? "Open" : "Decided"}
          {(q.options.length > 0 || q.subs.length > 0) && ` · ${under(q.options.length, q.subs.length)}`}
        </span>
        {!editing && (
          <span className={`bt-q${q.hand ? " ic-hand" : ""}`}>
            {q.label ? <b className="ic-letter">{q.label}</b> : null}
            {q.text}
          </span>
        )}
        {chosen && (
          <span className="bt-chosen-line">
            ✓ <span>{chosen.text}</span>
            {chosen.said?.speaker ? <small>· {chosen.said.speaker}</small> : null}
          </span>
        )}
        <span className="bt-row">
          <Byline author={q.author} prefix="" className="bt-by" />
          <span className="bt-fold">{q.options.length || q.subs.length ? (open ? `▾ hide ${q.options.length ? "options" : "questions"}` : `▸ ${under(q.options.length, q.subs.length)}`) : open ? "▾" : "▸ add options"}</span>
        </span>
      </button>
      <FromCall id={n.id} />
      {q.root && q.about && plan.cards[q.about] && onGo && (
        <span className="cv-from">
          <button type="button" className="cv-from-btn" title="Go to the card this question is about" onClick={(e) => (e.stopPropagation(), onGo(q.about!))}>
            About: {plan.cards[q.about]!.title} ›
          </button>
          {goalOf(plan, q.about) && goalOf(plan, q.about) !== q.about && (
            <button type="button" className="cv-from-btn" onClick={(e) => (e.stopPropagation(), onGo(goalOf(plan, q.about!)!))}>
              Initiative: {plan.cards[goalOf(plan, q.about)!]!.title} ›
            </button>
          )}
        </span>
      )}
      {editing && <Editable hand={q.hand} long className="sb-edit-title" label="Question" value={q.text} placeholder="Untitled question" onSave={(text) => (setEditing(false), text && text !== q.text && void act({ op: "edit", ref_id: q.id, field: "text", value: text }, "Saving the question"))} />}
      {open && (
        <div className="bt-tools">
          {adding ? (
            <Editable
              hand
              long
              className="sb-edit-text"
              label="Your option"
              value=""
              placeholder="Your option"
              onSave={(text) => {
                setAdding(false);
                if (text) void act({ op: "add_option", parent: q.id, text }, "Adding your option");
              }}
            />
          ) : (
            <span className="sb-row-btns">
              <button type="button" className="sb-btn sb-small" onClick={() => setAdding(true)}>
                + Option
              </button>
              <button type="button" className="sb-btn sb-small" onClick={() => onAsk(q.id, "Help me decide this question: lay out the options and what each leads to.")}>
                Think it through with Jamie
              </button>
              <button type="button" className="sb-btn sb-small" onClick={() => setEditing(true)}>
                Rewrite
              </button>
              <button type="button" className="sb-btn sb-small bs-dismiss-btn" onClick={() => void act(dismissQuestionRequest(q.id), "Dismissing decision")}>
                Dismiss
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function OptionNode({ n, style, b, act }: Props & Sty) {
  const o = b.choices[n.id]!;
  const dir = useContext(AuthorDirectory);
  const pros = o.effects.filter((e) => e.direction === "pro");
  const cons = o.effects.filter((e) => e.direction !== "pro");
  const pencil = o.by !== "person" && o.state === "open";
  if (o.minimized) {
    const minimizedByName = o.minimizedBy === "You" ? "You" : displayActor(o.minimizedBy ?? undefined, dir);
    return (
      <div data-tnode={n.id} data-id={n.id} data-minimized="true" className="bt-node bt-opt bt-opt-minimized" style={style}>
        <strong className={o.hand ? "ic-hand" : ""}>
          {o.label ? <b className="ic-letter">{o.label}</b> : null}
          {o.text}
        </strong>
        <span className="bt-row">
          <small className="bt-state">{minimizedByName ? `Minimized by ${minimizedByName}` : "Minimized"}</small>
          <button type="button" className="sb-btn sb-small" onClick={() => void act(reviveOptionRequest(o.id), "Reviving")}>
            Revive
          </button>
        </span>
      </div>
    );
  }
  return (
    <div data-tnode={n.id} data-id={n.id} className={`bt-node bt-opt bt-opt-${o.state}${pencil ? " bt-pencil" : ""}`} style={style}>
      {o.state === "chosen" && <span className="bt-stamp">✓ Chosen</span>}
      {o.state === "chosen" && o.said && (
        <small className="bt-said">
          {o.said.speaker}: “{o.said.quote}”
        </small>
      )}
      <strong className={o.hand ? "ic-hand" : ""}>
        {o.label ? <b className="ic-letter">{o.label}</b> : null}
        {o.text}
      </strong>
      <FromCall id={n.id} />
      {o.ratings && (
        <span className="ic-rate">
          <Pips label="Fast" score={o.ratings.fast} />
          <Pips label="Good" score={o.ratings.good} />
          <Pips label="Cheap" score={o.ratings.cheap} />
        </span>
      )}
      {(pros.length > 0 || cons.length > 0) && (
        <ul className="ic-effects">
          {pros.map((e, i) => (
            <li key={`p${i}`} title={e.description}>
              + {e.name}
            </li>
          ))}
          {cons.map((e, i) => (
            <li key={`c${i}`} className="ic-con" title={e.description}>
              − {e.name}
            </li>
          ))}
        </ul>
      )}
      <span className="bt-row">
        <small className="bt-state">
          {o.state === "chosen" ? "Chosen" : o.state === "rejected" ? "Not chosen" : "Open"}
          {o.recommended && o.state === "open" && <span className="bt-rec"> · Recommended</span>}
          {o.asks.length > 0 && ` · leads to ${o.asks.length} question${o.asks.length === 1 ? "" : "s"}`}
        </small>
        <Byline author={o.author} className="bt-by" />
      </span>
      <span className="sb-row-btns">
        {o.state === "chosen" ? (
          <button type="button" className="sb-btn sb-small" onClick={() => void act({ op: "unchoose", ref_id: o.id, reason: "changed my mind" }, "Un-choosing")}>
            Un-choose
          </button>
        ) : (
          <>
            <button type="button" className="sb-btn sb-small bt-choose" onClick={() => void act({ op: "choose", ref_id: o.id }, "Choosing")}>
              Choose this
            </button>
            <button type="button" className="sb-btn sb-small bs-minimize-btn" onClick={() => void act(minimizeOptionRequest(o.id), "Minimizing")}>
              Minimize
            </button>
          </>
        )}
      </span>
    </div>
  );
}

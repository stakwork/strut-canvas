// Full-canvas spatial left-to-right view for ONE brainstorm:
// Root Question -> Options -> chained follow-up Questions -> their Options ->
// far-right Downstream Features / On Map + Outcome Review.
// Built on Infinite Canvas's paper desk with zero <form> elements (sandbox-safe).
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Loader2 } from "lucide-react";
import {
  addOptionRequest,
  mergeBrainstormRequest,
  minimizeOptionRequest,
  OUTCOME_LABEL,
  reviveOptionRequest,
  setOutcomeRequest,
  shortQuestionTitle,
  type Brainstorms,
  type MergeFeatureSpec,
  type OutcomeVerdict,
} from "../lib/brainstorm";
import { displayActor } from "../lib/author";
import { shouldSubmitTextarea } from "../lib/keyboard";
import { isWaiting, milestoneTag, progress, type Card, type Plan, type State } from "../lib/plan";
import {
  SPATIAL_DOWNSTREAM_ID,
  SPATIAL_OUTCOME_ID,
  type SpatialLayout,
  type SpatialNode,
} from "../lib/thinktree";
import { Editable, type Act } from "./Details";
import { AuthorDirectory, Byline } from "./Byline";
import { Pips } from "./Brainstorm";
import { FromCall } from "./Transcript";
import { LinkedText } from "./CanvasRef";

const STATE_WORD: Record<State, string> = {
  idle: "Planned",
  prog: "In progress",
  done: "Done",
  block: "Blocked",
};

interface Props {
  layout: SpatialLayout;
  plan: Plan;
  b: Brainstorms;
  goal: string;
  picked: string | null;
  addingOptionFor: string | null;
  addingFollowFor: string | null;
  brainstormingFor?: ReadonlySet<string>;
  act: Act;
  onSelectNode: (id: string) => void;
  onPreviewBranch: (askId: string, optionId: string) => void;
  onStartAddOption: (askId: string | null) => void;
  onStartAddFollow: (optionId: string | null) => void;
  onAddedOption: (parentAskId: string, newId: string, text: string, makes: string[]) => void;
  onAddedFollow: (parentOptionId: string, newId: string, text: string) => void;
  onAskJamie: (nodeId: string, prompt: string) => void;
  onFocusBrainstormChat?: (questionId: string) => void;
  onDismissQuestion: (questionId: string) => Promise<void> | void;
  onUndismissQuestion: (questionId: string) => Promise<void> | void;
  onJumpToMapCard: (cardId?: string) => void;
  onMerged: (info: { milestoneId: string; featureIds: string[]; label: string }) => void;
  onSizes: (sizes: Record<string, number>) => void;
}

export function BrainstormView(p: Props) {
  const { layout } = p;
  const rootRef = useRef<HTMLDivElement>(null);

  // Measure actual rendered heights so columns & rows stack tightly with zero overlap.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const next: Record<string, number> = {};
    let changed = false;
    for (const n of el.querySelectorAll<HTMLElement>("[data-snode]")) {
      const id = n.dataset["snode"]!;
      const h = n.offsetHeight;
      if (h && Math.abs((layout.nodes[id]?.h ?? 0) - h) > 2) {
        next[id] = h;
        changed = true;
      }
    }
    if (changed) p.onSizes(next);
  });

  const spatialStyle: CSSProperties | undefined = layout.box
    ? { width: Math.max(1, layout.box.x1 - layout.box.x0), height: Math.max(1, layout.box.y1 - layout.box.y0) }
    : undefined;

  return (
    <div ref={rootRef} className="bt bs-spatial" style={spatialStyle} data-testid="ic-brainstorm-spatial">
      <svg className="sb-roads bs-links" aria-hidden="true">
        {layout.edges.map((e) => (
          <path key={e.id} className={`bs-edge bs-edge-${e.kind}`} d={e.d} />
        ))}
      </svg>
      {layout.order.map((id) => {
        const node = layout.nodes[id]!;
        const style: CSSProperties = { left: node.x, top: node.y, width: node.w };
        if (node.kind === "ask") return <AskCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "option") return <OptionCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "inline-option") return <InlineOptionCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "inline-follow") return <InlineFollowCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "brainstorming") return <BrainstormingStatusCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "downstream") return <DownstreamCard key={id} node={node} style={style} {...p} />;
        if (node.kind === "outcome") return <OutcomeCard key={id} node={node} style={style} {...p} />;
        return null;
      })}
    </div>
  );
}

function AskCard({ node, style, b, picked, brainstormingFor, act, onSelectNode, onStartAddOption, onAskJamie, onDismissQuestion, onUndismissQuestion }: Props & { node: SpatialNode; style: CSSProperties }) {
  const q = b.asks[node.id];
  if (!q) return null;
  const dir = useContext(AuthorDirectory);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const chosen = q.options.map((oid) => b.choices[oid]).find((c) => c?.state === "chosen");
  const isDecided = !q.open && (!!chosen || node.isTopic);
  const metaText = node.isTopic
    ? `Topic · ${q.subs.length} decision${q.subs.length === 1 ? "" : "s"}`
    : `Decision ${node.stepNum ?? 1} · ${isDecided ? "Decided" : "Open"}`;

  const handleDismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onDismissQuestion(q.id);
    } finally {
      setBusy(false);
    }
  };

  const handleUndismiss = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onUndismissQuestion(q.id);
    } finally {
      setBusy(false);
    }
  };

  if (q.dismissed) {
    const dismissedByName = q.dismissedBy === "You" ? "You" : displayActor(q.dismissedBy ?? undefined, dir);
    const prevStateLabel = isDecided ? "was decided" : "was open";
    return (
      <div
        data-snode={node.id}
        data-id={node.id}
        data-testid={`ic-bs-ask-${node.id}`}
        data-dismissed="true"
        className={`bt-node bs-ask-card bs-ask-dismissed${picked === node.id ? " sb-on" : ""}`}
        style={style}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button, a, [role='link']")) return;
          onSelectNode(node.id);
        }}
      >
        <div className="bs-ask-top">
          <span className="bs-ask-meta">
            <i className="bt-flag bt-flag-dismissed" aria-hidden="true" />
            {node.isTopic ? "Topic · Dismissed" : `Decision ${node.stepNum ?? 1} · Dismissed`}
          </span>
        </div>
        <strong className={`bs-ask-dismissed-title${q.hand ? " ic-hand" : ""}`}>
          {q.label ? <b className="ic-letter">{q.label}</b> : null}
          <LinkedText text={q.text} />
        </strong>
        <div className="bs-ask-dismissed-foot">
          <span className="bs-ask-dismissed-by">
            {dismissedByName ? `Dismissed by ${dismissedByName}` : "Dismissed"}
            {!node.isTopic ? ` · ${prevStateLabel}` : ""}
          </span>
          <button
            type="button"
            className="sb-btn sb-small bs-undo-btn"
            data-testid={`ic-bs-undo-dismiss-${q.id}`}
            title="Undo dismiss — restore decision to its previous state"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              void handleUndismiss();
            }}
          >
            Undo
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-snode={node.id}
      data-id={node.id}
      data-testid={`ic-bs-ask-${node.id}`}
      className={`bt-node bs-ask-card${isDecided ? " bs-ask-decided" : " bs-ask-open"}${picked === node.id ? " sb-on" : ""}`}
      style={style}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, textarea, input, a, [role='link']")) return;
        onSelectNode(node.id);
      }}
    >
      <div className="bs-ask-top">
        <span className="bs-ask-meta">
          <i className={`bt-flag ${isDecided ? "bt-flag-done" : "bt-flag-open"}`} aria-hidden="true" />
          {metaText}
        </span>
        <button
          type="button"
          className="bs-micro-btn"
          title="Rewrite question"
          aria-label="Rewrite question"
          onClick={(e) => {
            e.stopPropagation();
            setEditing((v) => !v);
          }}
        >
          Edit
        </button>
      </div>

      {editing ? (
        <Editable
          hand={q.hand}
          long
          className="sb-edit-title"
          label="Question"
          value={q.text}
          placeholder="What do we need to decide?"
          onSave={(text) => {
            setEditing(false);
            if (text && text !== q.text) {
              void act({ op: "edit", ref_id: q.id, field: "text", value: text }, "Saving question");
            }
          }}
        />
      ) : (
        <h3 className={`bs-ask-title${q.hand ? " ic-hand" : ""}`}>
          {q.label ? <b className="ic-letter">{q.label}</b> : null}
          <LinkedText text={q.text} />
        </h3>
      )}

      {chosen && (
        <div className="bt-chosen-line bs-chosen-pill">
          <span className="bs-chosen-check" aria-hidden="true">✓</span>
          <span>
            {chosen.label ? `${chosen.label} · ` : ""}
            <LinkedText text={chosen.text} />
          </span>
          {chosen.said?.speaker ? <small>· {chosen.said.speaker}</small> : null}
        </div>
      )}

      <FromCall id={q.id} />

      <div className="bs-ask-foot">
        <span className="bs-ask-author">
          <Byline author={q.author} prefix="" className="bt-by" />
          {!node.isTopic && q.options.length > 0 && (() => {
            const minCount = q.options.filter((oid) => b.choices[oid]?.minimized).length;
            const activeCount = q.options.length - minCount;
            return (
              <span className="bs-opt-count">
                {minCount > 0
                  ? `${activeCount} option${activeCount === 1 ? "" : "s"} · ${minCount} minimized`
                  : `${q.options.length} option${q.options.length === 1 ? "" : "s"}`}
              </span>
            );
          })()}
        </span>
        <span className="bs-ask-actions">
          {!node.isTopic && (
            <button
              type="button"
              className="sb-btn sb-small bs-inline-trigger"
              data-testid={`ic-bs-add-opt-${q.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onStartAddOption(q.id);
              }}
            >
              + Option
            </button>
          )}
          {q.options.length === 0 && !node.isTopic && !brainstormingFor?.has(q.id) && (
            <button
              type="button"
              className="sb-btn sb-small"
              onClick={(e) => {
                e.stopPropagation();
                onAskJamie(q.id, `Help me decide "${q.text}": lay out 2–3 clear options with pros, cons, ratings, and what features each creates.`);
              }}
            >
              Ask Jamie
            </button>
          )}
          <button
            type="button"
            className="sb-btn sb-small bs-dismiss-btn"
            data-testid={`ic-bs-dismiss-${q.id}`}
            title="Dismiss decision — minimize and grey out without deleting (undoable)"
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              void handleDismiss();
            }}
          >
            Dismiss
          </button>
        </span>
      </div>
    </div>
  );
}

function OptionCard({
  node,
  style,
  b,
  picked,
  act,
  onSelectNode,
  onPreviewBranch,
  onStartAddFollow,
}: Props & { node: SpatialNode; style: CSSProperties }) {
  const refId = node.refId ?? node.id;
  const o = b.choices[refId];
  if (!o) return null;
  const parentAsk = Object.values(b.asks).find((a) => a.options.includes(o.id));
  const isChosen = o.state === "chosen";
  const isRejected = o.state === "rejected" || (parentAsk && !parentAsk.open && !isChosen);
  const pros = o.effects.filter((e) => e.direction === "pro");
  const cons = o.effects.filter((e) => e.direction !== "pro");
  const followAsks = o.asks.filter((fq) => !!b.asks[fq]);
  const dir = useContext(AuthorDirectory);
  const [busy, setBusy] = useState(false);

  const handleChoose = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await act({ op: "choose", ref_id: o.id }, isRejected ? "Switching choice" : "Choosing option");
    } finally {
      setBusy(false);
    }
  };

  const handleUnchoose = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await act({ op: "unchoose", ref_id: o.id, reason: "changed my mind" }, "Un-choosing option");
    } finally {
      setBusy(false);
    }
  };

  const handleMinimize = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await act(minimizeOptionRequest(o.id), "Minimizing option");
    } finally {
      setBusy(false);
    }
  };

  const handleRevive = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await act(reviveOptionRequest(o.id), "Reviving option");
    } finally {
      setBusy(false);
    }
  };

  if (o.minimized) {
    const minimizedByName = o.minimizedBy === "You" ? "You" : displayActor(o.minimizedBy ?? undefined, dir);
    return (
      <div
        data-snode={node.id}
        data-id={o.id}
        data-testid={`ic-bs-opt-${node.id}`}
        data-minimized="true"
        className={`bt-node bs-opt-card bs-opt-minimized${picked === o.id ? " sb-on" : ""}`}
        style={style}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button, a, [role='link']")) return;
          onSelectNode(o.id);
        }}
      >
        <div className="bs-opt-head bs-opt-min-head">
          {o.label && <span className="bs-opt-letter">{o.label}</span>}
          <strong className={`bs-opt-title bs-opt-min-title${o.hand ? " ic-hand" : ""}`}>
            <LinkedText text={o.text} />
          </strong>
        </div>
        <div className="bs-opt-min-foot">
          <span className="bs-opt-min-by">
            {minimizedByName ? `Minimized by ${minimizedByName}` : "Minimized"}
          </span>
          <button
            type="button"
            className="sb-btn sb-small bs-revive-btn"
            data-testid={`ic-bs-revive-${o.id}`}
            disabled={busy}
            onClick={(e) => {
              e.stopPropagation();
              void handleRevive();
            }}
          >
            Revive
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-snode={node.id}
      data-id={o.id}
      data-testid={`ic-bs-opt-${node.id}`}
      className={`bt-node bs-opt-card${isChosen ? " bs-opt-chosen" : isRejected ? " bs-opt-rejected" : ""}${picked === o.id ? " sb-on" : ""}`}
      style={style}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, a, [role='link']")) return;
        onSelectNode(o.id);
      }}
    >
      <div className="bs-opt-head">
        {o.label && <span className={`bs-opt-letter${isChosen ? " bs-opt-letter-chosen" : ""}`}>{o.label}</span>}
        <strong className={`bs-opt-title${o.hand ? " ic-hand" : ""}`}><LinkedText text={o.text} /></strong>
        {isChosen ? (
          <span className="bs-badge bs-badge-chosen">Chosen</span>
        ) : isRejected ? (
          <span className="bs-badge bs-badge-muted">Passed over</span>
        ) : o.recommended ? (
          <span className="bs-badge bs-badge-rec">Recommended</span>
        ) : null}
      </div>

      {isChosen && o.said && (
        <small className="bt-said">
          {o.said.speaker}: “<LinkedText text={o.said.quote} />”
        </small>
      )}
      <FromCall id={o.id} />

      {o.ratings && (
        <div className="ic-rate bs-opt-rate">
          <Pips label="Fast" score={o.ratings.fast} />
          <Pips label="Good" score={o.ratings.good} />
          <Pips label="Cheap" score={o.ratings.cheap} />
        </div>
      )}

      {(pros.length > 0 || cons.length > 0) && (
        <ul className="ic-effects bs-opt-effects">
          {pros.map((e, i) => (
            <li key={`p${i}`} title={e.description}>
              <span className="bs-eff-plus" aria-hidden="true">+</span>
              <span><LinkedText text={e.name} /></span>
            </li>
          ))}
          {cons.map((e, i) => (
            <li key={`c${i}`} className="ic-con" title={e.description}>
              <span className="bs-eff-minus" aria-hidden="true">−</span>
              <span><LinkedText text={e.name} /></span>
            </li>
          ))}
        </ul>
      )}

      <div className="bs-opt-meta">
        <Byline author={o.author} prefix="" className="bt-by" />
        <span className="bs-opt-right-meta">
          {followAsks.length > 0
            ? followAsks.length === 1
              ? "Leads to follow-up"
              : `${followAsks.length} follow-ups`
            : o.makes.length > 0
              ? `${o.makes.length} feature${o.makes.length === 1 ? "" : "s"}`
              : ""}
        </span>
      </div>

      <div className="bs-opt-actions">
        {isChosen ? (
          <>
            <button
              type="button"
              className="sb-btn sb-small"
              data-testid={`ic-bs-unchoose-${o.id}`}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleUnchoose();
              }}
            >
              Un-choose
            </button>
            <button
              type="button"
              className="sb-btn sb-small"
              data-testid={`ic-bs-add-follow-${o.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onStartAddFollow(o.id);
              }}
            >
              + Follow-up
            </button>
          </>
        ) : isRejected ? (
          <>
            <button
              type="button"
              className="sb-btn sb-small bs-switch-btn"
              data-testid={`ic-bs-choose-${o.id}`}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleChoose();
              }}
            >
              Switch to this
            </button>
            <button
              type="button"
              className="sb-btn sb-small bs-minimize-btn"
              data-testid={`ic-bs-minimize-${o.id}`}
              title="Minimize option — remove from active consideration without deleting"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleMinimize();
              }}
            >
              Minimize
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="sb-btn sb-small sb-primary"
              data-testid={`ic-bs-choose-${o.id}`}
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleChoose();
              }}
            >
              Choose
            </button>
            <button
              type="button"
              className="sb-btn sb-small"
              data-testid={`ic-bs-add-follow-${o.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onStartAddFollow(o.id);
              }}
            >
              + Follow-up
            </button>
            {followAsks.length > 0 && !node.branchShown && parentAsk && (
              <button
                type="button"
                className="sb-btn sb-small"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreviewBranch(parentAsk.id, o.id);
                }}
              >
                Brainstorm ›
              </button>
            )}
            <button
              type="button"
              className="sb-btn sb-small bs-minimize-btn"
              data-testid={`ic-bs-minimize-${o.id}`}
              title="Minimize option — remove from active consideration without deleting"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleMinimize();
              }}
            >
              Minimize
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function InlineOptionCard({
  node,
  style,
  act,
  onStartAddOption,
  onAddedOption,
}: Props & { node: SpatialNode; style: CSSProperties }) {
  const parentId = node.parentId ?? "";
  const [title, setTitle] = useState("");
  const [featTitle, setFeatTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [parentId]);

  const save = async () => {
    const clean = title.trim();
    if (!clean || !parentId || saving) {
      inputRef.current?.focus();
      return;
    }
    const makes = featTitle.trim() ? [featTitle.trim()] : [];
    setSaving(true);
    try {
      const out = await act(addOptionRequest({ parent: parentId, text: clean, makes }), "Adding option");
      const newId = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
      setTitle("");
      setFeatTitle("");
      onStartAddOption(null);
      if (newId) onAddedOption(parentId, newId, clean, makes);
    } finally {
      setSaving(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onStartAddOption(null);
    }
  };

  return (
    <div
      data-snode={node.id}
      data-testid="ic-bs-inline-option"
      className="bt-node bs-inline-card"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="sb-meta">New option</span>
      <input
        ref={inputRef}
        type="text"
        className="bs-inline-input"
        placeholder="Option title…"
        aria-label="Option title"
        data-testid="ic-bs-inline-option-title"
        value={title}
        disabled={saving}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={onKey}
      />
      <input
        type="text"
        className="bs-inline-input"
        placeholder="Feature it creates (optional)"
        aria-label="Feature it creates"
        data-testid="ic-bs-inline-option-feature"
        value={featTitle}
        disabled={saving}
        onChange={(e) => setFeatTitle(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="bs-inline-foot">
        <button type="button" className="sb-btn sb-small" disabled={saving} onClick={() => onStartAddOption(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="sb-btn sb-small sb-primary"
          data-testid="ic-bs-inline-option-save"
          disabled={saving || !title.trim()}
          onClick={() => void save()}
        >
          {saving ? "Adding…" : "Add option"}
        </button>
      </div>
    </div>
  );
}

function InlineFollowCard({
  node,
  style,
  act,
  onStartAddFollow,
  onAddedFollow,
}: Props & { node: SpatialNode; style: CSSProperties }) {
  const parentOptionId = node.parentId ?? "";
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [parentOptionId]);

  const save = async () => {
    const raw = text.trim();
    if (!raw || !parentOptionId || saving) {
      inputRef.current?.focus();
      return;
    }
    const qText = raw.endsWith("?") ? raw : `${raw}?`;
    setSaving(true);
    try {
      const out = await act({ op: "add_question", parent: parentOptionId, text: qText }, "Adding follow-up question");
      const newId = out && typeof out["ref_id"] === "string" ? out["ref_id"] : null;
      setText("");
      onStartAddFollow(null);
      if (newId) onAddedFollow(parentOptionId, newId, qText);
    } finally {
      setSaving(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      void save();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onStartAddFollow(null);
    }
  };

  return (
    <div
      data-snode={node.id}
      data-testid="ic-bs-inline-follow"
      className="bt-node bs-inline-card bs-inline-follow"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="sb-meta">Follow-up decision</span>
      <input
        ref={inputRef}
        type="text"
        className="bs-inline-input"
        placeholder="What does choosing this raise?"
        aria-label="Follow-up decision"
        data-testid="ic-bs-inline-follow-input"
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="bs-inline-foot">
        <button type="button" className="sb-btn sb-small" disabled={saving} onClick={() => onStartAddFollow(null)}>
          Cancel
        </button>
        <button
          type="button"
          className="sb-btn sb-small sb-primary"
          data-testid="ic-bs-inline-follow-save"
          disabled={saving || !text.trim()}
          onClick={() => void save()}
        >
          {saving ? "Adding…" : "Add follow-up"}
        </button>
      </div>
    </div>
  );
}

function BrainstormingStatusCard({
  node,
  style,
  layout,
  onFocusBrainstormChat,
}: Props & { node: SpatialNode; style: CSSProperties }) {
  const questionId = node.parentId ?? layout.rootId;
  return (
    <div
      data-snode={node.id}
      data-testid="ic-bs-brainstorming-card"
      className="bt-node bs-brainstorming-card"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="bs-brainstorming-row">
        <Loader2 className="size-4 animate-spin bs-brainstorming-spin" aria-hidden="true" />
        <strong className="bs-brainstorming-text">Jamie is brainstorming options…</strong>
      </div>
      <div className="bs-brainstorming-foot">
        <button
          type="button"
          className="sb-btn sb-small"
          data-testid="ic-bs-view-in-chat"
          onClick={(e) => {
            e.stopPropagation();
            onFocusBrainstormChat?.(questionId);
          }}
        >
          View in chat
        </button>
      </div>
    </div>
  );
}

function DownstreamCard({
  node,
  style,
  layout,
  plan,
  b,
  goal,
  act,
  onJumpToMapCard,
  onMerged,
}: Props & { node: SpatialNode; style: CSSProperties }) {
  const root = b.asks[layout.rootId];
  const { trace } = layout;
  const milestones = useMemo(
    () =>
      (plan.kids[goal] ?? [])
        .map((id) => plan.cards[id])
        .filter((c): c is Card => !!c && c.role === "group" && !c.pencil),
    [plan, goal],
  );

  // Default target milestone: anchorHint milestone, or about milestone/feature's milestone, or first milestone / new.
  const defaultTarget = useMemo(() => {
    const hintTarget = root?.anchorHint?.target;
    if (hintTarget && milestones.some((m) => m.id === hintTarget)) return hintTarget;
    if (root?.about && plan.cards[root.about]) {
      const ac = plan.cards[root.about]!;
      if (ac.role === "group" && milestones.some((m) => m.id === ac.id)) return ac.id;
      if (ac.role === "work") {
        const p = plan.parent[ac.id];
        if (p && milestones.some((m) => m.id === p)) return p;
      }
    }
    return milestones[0]?.id ?? "__new__";
  }, [root, plan, milestones]);

  const [targetMs, setTargetMs] = useState<string>(defaultTarget);
  const [newMsTitle, setNewMsTitle] = useState<string>(() => (root ? shortQuestionTitle(root.text, 60) : ""));
  const [customItems, setCustomItems] = useState<string[]>([]);
  const [newFeatInput, setNewFeatInput] = useState("");
  const [addingMore, setAddingMore] = useState(false);
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    setTargetMs(defaultTarget);
    setAddingMore(false);
    setCustomItems([]);
    setNewFeatInput("");
  }, [layout.rootId, defaultTarget]);

  const producedList = trace.producedCards
    .map((id) => plan.cards[id])
    .filter((c): c is Card => !!c && !c.pencil);

  // If decided and already linked to real features/milestones on the map (and not adding more), show live On Map view!
  if (producedList.length > 0 && !addingMore) {
    const producedFeats = producedList.filter((c) => c.role === "work");
    const firstMsId =
      producedFeats[0] ? plan.parent[producedFeats[0].id] : producedList.find((c) => c.role === "group")?.id;
    const msCard = firstMsId ? plan.cards[firstMsId] : undefined;
    const msTag = producedFeats[0] ? milestoneTag(plan, producedFeats[0].id) : msCard ? `M${msCard.seq}` : null;
    const prog = msCard ? progress(plan, msCard.id) : { done: producedFeats.filter((f) => f.state === "done").length, total: producedFeats.length };

    return (
      <div
        data-snode={SPATIAL_DOWNSTREAM_ID}
        data-testid="ic-bs-on-map"
        className="bt-node bs-out-card bs-out-onmap"
        style={style}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="sb-meta bs-out-meta-done">
          Created{msTag ? ` · ${msTag}` : ""}
          {prog.total > 0 ? ` · ${prog.done} of ${prog.total} done` : ""}
        </span>
        <h4 className="bs-out-title">
          {msCard ? msCard.title : `${producedList.length} linked card${producedList.length === 1 ? "" : "s"}`}
        </h4>
        <div className="bs-out-list">
          {producedList.map((card) => {
            const waiting = card.role === "work" && isWaiting(plan, card.id);
            const hasSeq = card.role === "work" && typeof card.props["sequence"] === "number";
            const stText = waiting ? "Waiting" : STATE_WORD[card.state];
            const deps = (plan.deps[card.id] ?? []).map((pid) => plan.cards[pid]).filter(Boolean);
            return (
              <button
                key={card.id}
                type="button"
                className={`bs-out-item bs-out-item-${card.state}`}
                data-testid={`ic-bs-produced-${card.id}`}
                onClick={() => onJumpToMapCard(card.id)}
              >
                {hasSeq ? (
                  <span className="sb-step-num bs-out-step">{card.seq}</span>
                ) : (
                  <i className={`sb-dot sb-s-${card.state}`} aria-hidden="true" />
                )}
                <span className="bs-out-item-text">
                  <strong>{card.title}</strong>
                  {deps.length > 0 && (
                    <small>
                      After {deps.map((d) => (typeof d!.props["sequence"] === "number" ? `step ${d!.seq}` : d!.title)).join(", ")}
                    </small>
                  )}
                </span>
                <span className="bs-out-item-state">{stText}</span>
              </button>
            );
          })}
        </div>
        <div className="bs-out-foot">
          <button
            type="button"
            className="sb-btn sb-small"
            data-testid="ic-bs-view-on-map"
            onClick={() => onJumpToMapCard(producedFeats[0]?.id ?? producedList[0]?.id)}
          >
            View on map
          </button>
          <button
            type="button"
            className="sb-btn sb-small"
            data-testid="ic-bs-add-more-features"
            onClick={() => setAddingMore(true)}
          >
            + Add feature
          </button>
        </div>
      </div>
    );
  }

  // Downstream preview / Merge-to-map card
  const seeded: MergeFeatureSpec[] = trace.candidateFeatures.map((cf) => ({
    title: cf.title,
    step: cf.step,
    depsIdx: cf.depsIdx,
    optionId: cf.optionId,
  }));
  const allToAdd: MergeFeatureSpec[] = [
    ...seeded,
    ...customItems.map((title, i) => ({
      title,
      step: seeded.length + i === 0 ? 1 : 2,
      depsIdx: seeded.length + i === 0 ? [] : [0],
      optionId: trace.chosenOptions[trace.chosenOptions.length - 1],
    })),
  ];

  const canMerge = (trace.allChosen || (root && !root.open) || trace.anyChosen) && trace.openCount === 0 && allToAdd.length > 0;
  const nextMsNum =
    Math.max(
      0,
      ...milestones.map((m, i) => (Number.isFinite(m.seq) && m.seq < Number.MAX_SAFE_INTEGER ? m.seq : i + 1)),
    ) + 1;
  const selectedMs = milestones.find((m) => m.id === targetMs);
  const selectedMsLabel = selectedMs
    ? `M${Number.isFinite(selectedMs.seq) && selectedMs.seq < Number.MAX_SAFE_INTEGER ? selectedMs.seq : milestones.indexOf(selectedMs) + 1}`
    : `M${nextMsNum}`;

  const addInlineFeature = () => {
    const t = newFeatInput.trim();
    if (!t) return;
    setCustomItems((prev) => [...prev, t]);
    setNewFeatInput("");
  };

  const handleMerge = async () => {
    if (!canMerge || merging || !root) return;
    setMerging(true);
    try {
      const req = mergeBrainstormRequest({
        rootId: root.id,
        targetMilestoneId: targetMs,
        milestoneTitle: targetMs === "__new__" ? newMsTitle.trim() || shortQuestionTitle(root.text, 60) : undefined,
        features: allToAdd,
        optionIds: trace.chosenOptions,
      });
      const out = await act(req, `Creating ${allToAdd.length} feature${allToAdd.length === 1 ? "" : "s"}`);
      if (out) {
        const featureIds = Array.isArray(out["feature_refs"]) ? (out["feature_refs"] as string[]) : [];
        const milestoneId = typeof out["target"] === "string" ? out["target"] : targetMs;
        const createdCount = featureIds.length || allToAdd.length;
        setCustomItems([]);
        setAddingMore(false);
        onMerged({
          milestoneId,
          featureIds,
          label: `Created ${createdCount} feature${createdCount === 1 ? "" : "s"} in ${targetMs === "__new__" ? `new milestone ${selectedMsLabel}` : selectedMsLabel}.`,
        });
      }
    } finally {
      setMerging(false);
    }
  };

  return (
    <div
      data-snode={SPATIAL_DOWNSTREAM_ID}
      data-testid="ic-bs-downstream"
      className="bt-node bs-out-card bs-out-preview"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="bs-out-head-row">
        <span className="sb-meta">Next step</span>
        {addingMore && (
          <button type="button" className="bs-micro-btn" onClick={() => setAddingMore(false)}>
            Cancel
          </button>
        )}
      </div>
      <h4 className="bs-out-title">
        {allToAdd.length > 0
          ? `${allToAdd.length} feature card${allToAdd.length === 1 ? "" : "s"} ready`
          : "Create feature cards"}
      </h4>

      {allToAdd.length > 0 ? (
        <div className="bs-out-list">
          {allToAdd.map((f, idx) => {
            const isCustom = idx >= seeded.length;
            return (
              <div key={`${f.title}-${idx}`} className="bs-out-item bs-out-item-preview">
                <span className="sb-step-num bs-out-step">{f.step ?? idx + 1}</span>
                <span className="bs-out-item-text">
                  <strong>{f.title}</strong>
                  {f.depsIdx && f.depsIdx.length > 0 && <small>Depends on step 1</small>}
                </span>
                {isCustom && (
                  <button
                    type="button"
                    className="sb-unlink"
                    aria-label={`Remove ${f.title}`}
                    onClick={() => setCustomItems((prev) => prev.filter((_, j) => j !== idx - seeded.length))}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="bs-out-hint">
          No feature cards suggested yet. Type a feature name below to add one.
        </p>
      )}

      <div className="bs-out-add-row">
        <input
          type="text"
          className="bs-inline-input"
          placeholder="+ Add feature name…"
          aria-label="Add feature name"
          data-testid="ic-bs-merge-feat-input"
          value={newFeatInput}
          onChange={(e) => setNewFeatInput(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              addInlineFeature();
            }
          }}
        />
        <button
          type="button"
          className="sb-btn sb-small"
          data-testid="ic-bs-merge-feat-add"
          disabled={!newFeatInput.trim()}
          onClick={addInlineFeature}
        >
          Add
        </button>
      </div>

      <label className="bs-merge-dest">
        <span>Create in</span>
        <select
          className="bs-target-select"
          aria-label="Target milestone"
          data-testid="ic-bs-merge-target"
          value={targetMs}
          onChange={(e) => setTargetMs(e.target.value)}
        >
          {milestones.map((m, idx) => {
            const num = Number.isFinite(m.seq) && m.seq < Number.MAX_SAFE_INTEGER ? m.seq : idx + 1;
            return (
              <option key={m.id} value={m.id}>
                M{num} · {m.title}
              </option>
            );
          })}
          <option value="__new__">New milestone (M{nextMsNum})</option>
        </select>
      </label>

      {targetMs === "__new__" && (
        <input
          type="text"
          className="bs-inline-input"
          placeholder="New milestone title…"
          aria-label="New milestone title"
          data-testid="ic-bs-merge-new-ms-title"
          value={newMsTitle}
          onChange={(e) => setNewMsTitle(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
      )}

      <button
        type="button"
        className={`sb-btn sb-small bs-merge-btn${canMerge ? " bs-accent-done" : ""}`}
        data-testid="ic-bs-merge-submit"
        disabled={!canMerge || merging}
        onClick={() => void handleMerge()}
      >
        {merging
          ? "Creating features…"
          : allToAdd.length === 0
            ? "Add a feature name above"
            : targetMs === "__new__"
              ? `Create ${allToAdd.length} feature${allToAdd.length === 1 ? "" : "s"} in new milestone`
              : `Create ${allToAdd.length} feature${allToAdd.length === 1 ? "" : "s"} in ${selectedMsLabel}`}
      </button>
    </div>
  );
}

const VERDICTS: Array<{ value: OutcomeVerdict; label: string; tone: string }> = [
  { value: "worked_well", label: "Worked well", tone: "done" },
  { value: "mixed", label: "Mixed", tone: "open" },
  { value: "revisit", label: "Revisit", tone: "revisit" },
];

function OutcomeCard({ style, layout, b, act }: Props & { node: SpatialNode; style: CSSProperties }) {
  const root = b.asks[layout.rootId];
  const [note, setNote] = useState(root?.outcomeNote ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNote(root?.outcomeNote ?? "");
  }, [root?.id, root?.outcomeNote]);

  if (!root) return null;

  const setVerdict = async (v: OutcomeVerdict) => {
    const next: OutcomeVerdict | "" = root.outcome === v ? "" : v;
    setSaving(true);
    try {
      await act(setOutcomeRequest(root.id, { outcome: next }), next ? `Marking outcome "${OUTCOME_LABEL[next]}"` : "Clearing outcome");
    } finally {
      setSaving(false);
    }
  };

  const commitNote = async () => {
    const trimmed = note.trim();
    if (trimmed === root.outcomeNote.trim()) return;
    setSaving(true);
    try {
      await act(setOutcomeRequest(root.id, { note: trimmed }), "Saving outcome note");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-snode={SPATIAL_OUTCOME_ID}
      data-testid="ic-bs-outcome-card"
      className="bt-node bs-out-card bs-outcome-card"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="bs-out-head-row">
        <span className="sb-meta">Outcome review</span>
        <span className={`bs-outcome-status${root.outcome ? ` bs-outcome-status-${root.outcome}` : ""}`}>
          {root.outcome ? OUTCOME_LABEL[root.outcome] : "Not rated"}
        </span>
      </div>

      <div className="bs-outcome-pills" role="group" aria-label="Outcome rating">
        {VERDICTS.map((v) => {
          const on = root.outcome === v.value;
          return (
            <button
              key={v.value}
              type="button"
              className={`bs-outcome-pill bs-outcome-pill-${v.tone}${on ? " is-on" : ""}`}
              aria-pressed={on}
              data-testid={`ic-bs-outcome-${v.value}`}
              disabled={saving}
              onClick={() => void setVerdict(v.value)}
            >
              <i className={`bs-outcome-dot bs-outcome-dot-${v.tone}`} aria-hidden="true" />
              <span>{v.label}</span>
            </button>
          );
        })}
      </div>

      <textarea
        className="bs-outcome-note"
        rows={2}
        placeholder="Short note on how this decision held up"
        aria-label="Outcome review note"
        data-testid="ic-bs-outcome-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => void commitNote()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (shouldSubmitTextarea(e, "mod-enter")) {
            e.preventDefault();
            void commitNote();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

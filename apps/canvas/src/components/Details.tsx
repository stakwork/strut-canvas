// What the graph holds on a picked card, and a person's hand on it: press a
// line to rewrite it, pick a status, set a date, set feature step order or
// dependencies, mark it blocked. Each change is one `ops` run on the card's
// own node, as the viewer; what was typed stays on screen until the plan is
// read again.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  addDepRequest,
  editRequest,
  initiativeWorkIds,
  isWaiting,
  milestoneTag,
  removeDepRequest,
  stateOf,
  waitingOn,
  wouldCreateCycle,
  type Card,
  type Fact,
  type OpsInput,
  type Plan,
  type Roles,
} from "../lib/plan";
import { suggestionDiffers, type SuggestedStatus } from "../lib/read";
import { fontOf } from "../lib/font";
import { authorName, authorOf } from "../lib/author";
import { Byline } from "./Byline";

/** Run one write; null when it did not happen. */
export type Act = (input: OpsInput, label: string) => Promise<Record<string, unknown> | null>;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const day = (v: unknown) => {
  const d = typeof v === "string" || typeof v === "number" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
/** "IN_PROGRESS" → "In progress". */
export const words = (status: string) => {
  const s = status.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** A line of text a person rewrites in place: press it, type, Enter (⌘Enter on a long one) or click away to keep, Escape to drop. */
export function Editable({ value, placeholder, long, className, label, onSave, hand }: { value: string; placeholder: string; long?: boolean; className?: string; label: string; onSave: (next: string) => void; hand?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    if (draft === null || !el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);
  const cls = `${className ?? ""}${hand ? " ic-hand" : ""}`;
  if (draft === null) {
    return (
      <button type="button" className={`sb-edit ${cls}${value ? "" : " sb-empty"}`} aria-label={`${label}: press to edit`} onClick={() => setDraft(value)}>
        {value || placeholder}
      </button>
    );
  }
  const keep = () => {
    const next = draft.trim();
    setDraft(null);
    if (next !== value) onSave(next);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") setDraft(null);
    if (e.key === "Enter" && !e.nativeEvent.isComposing && (!long || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      keep();
    }
  };
  return <textarea ref={box} autoFocus rows={1} className={`sb-edit sb-editing ${cls}`} aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={keep} onKeyDown={onKey} />;
}

/** A card's own details: title, status, step sequence (on features), description, dates, and whether it is blocked. */
export function CardFacts({ card, roles, act, suggested, onDismissLive }: { card: Card; roles: Roles; act: Act; suggested?: SuggestedStatus | null; onDismissLive?: (status: string) => void }) {
  // What was just typed, shown until the plan is read again and carries it.
  const [typed, setTyped] = useState<Record<string, unknown>>({});
  const [busySuggest, setBusySuggest] = useState(false);
  const storedSeq = typeof card.props["sequence"] === "number" && Number.isFinite(card.props["sequence"]) ? String(card.props["sequence"]) : "";
  const [seqDraft, setSeqDraft] = useState(storedSeq);
  const [seqErr, setSeqErr] = useState<string | null>(null);
  useEffect(() => {
    setTyped({});
    setBusySuggest(false);
    setSeqDraft(storedSeq);
    setSeqErr(null);
  }, [card.id, card.props, storedSeq]);
  const p = { ...card.props, ...typed };
  const write = async (fact: Fact, shown: Record<string, unknown>, label: string) => {
    const before = typed;
    setTyped({ ...typed, ...shown });
    const done = await act(editRequest(roles, card, fact), label);
    if (!done) setTyped(before);
    return !!done;
  };
  const currentSeq = typeof p["sequence"] === "number" && Number.isFinite(p["sequence"]) ? String(p["sequence"]) : "";
  const commitSeq = async () => {
    const trimmed = seqDraft.trim();
    if (trimmed === currentSeq) {
      setSeqErr(null);
      return;
    }
    if (!trimmed) {
      setSeqErr(null);
      const ok = await write({ sequence: "" }, { sequence: undefined }, "Clearing step order");
      if (!ok) setSeqDraft(currentSeq);
      return;
    }
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < 1) {
      setSeqErr("Enter a whole number (1 or higher).");
      return;
    }
    setSeqErr(null);
    const ok = await write({ sequence: String(n) }, { sequence: n }, `Setting step to ${n}`);
    if (!ok) setSeqDraft(currentSeq);
  };
  const clearSeq = async () => {
    setSeqErr(null);
    setSeqDraft("");
    const ok = await write({ sequence: "" }, { sequence: undefined }, "Clearing step order");
    if (!ok) setSeqDraft(currentSeq);
  };
  const status = str(p["status"]);
  const statuses = roles.statuses[card.role];
  const options = status && !statuses.some((s) => s.toLowerCase() === status.toLowerCase()) ? [status, ...statuses] : statuses;
  const dueKey = roles.due[card.role];
  const due = dueKey ? day(p[dueKey]) : null;
  const created = day(p["created_at"]) ?? day(p["date_added_to_graph"]);
  const completed = day(p["completed_at"]);
  const blocked = p[roles.blocked] === true || p[roles.blocked] === "true";
  const showSuggested = suggested && suggestionDiffers(status, blocked, suggested);
  const confirmSuggested = async () => {
    if (!suggested || busySuggest) return;
    setBusySuggest(true);
    try {
      if (suggested.source === "stored") {
        await act({ op: "confirm_status", ref_id: card.id }, `Confirming status: ${words(suggested.status)}`);
      } else {
        await act(
          { op: "set_status", ref_id: card.id, value: suggested.status, ...(suggested.reason ? { reason: suggested.reason } : {}) },
          `Setting status to ${words(suggested.status)}`,
        );
      }
    } finally {
      setBusySuggest(false);
    }
  };
  const dismissSuggested = async () => {
    if (!suggested || busySuggest) return;
    if (suggested.source === "live") {
      onDismissLive?.(suggested.status);
      return;
    }
    setBusySuggest(true);
    try {
      await act({ op: "dismiss_status", ref_id: card.id }, "Dismissing suggested status");
    } finally {
      setBusySuggest(false);
    }
  };
  return (
    <>
      <Editable hand={fontOf("plan", card.by) === "hand"} className="sb-edit-title" label="Title" value={str(p["name"]) || card.title} placeholder="Untitled" onSave={(name) => name && void write({ name }, { name }, "Renaming")} />
      <Editable long className="sb-edit-text" label="Description" value={str(p[roles.description])} placeholder="Add a description" onSave={(description) => void write({ description }, { [roles.description]: description }, "Saving the description")} />
      {showSuggested && (
        <div className="sb-suggest" data-testid="ic-suggested-status">
          <div className="sb-suggest-head">
            <i className={`sb-dot sb-s-${stateOf(suggested.status, suggested.status === "blocked")}`} />
            <span>
              <strong>Suggested: {words(suggested.status)}</strong>
              {suggested.reason ? <span className="sb-suggest-why"> — {suggested.reason}</span> : null}
            </span>
          </div>
          <span className="sb-row-btns">
            <button type="button" className="sb-btn sb-small sb-primary" disabled={busySuggest} data-testid="ic-confirm-status" onClick={() => void confirmSuggested()}>
              Confirm
            </button>
            <button type="button" className="sb-btn sb-small" disabled={busySuggest} data-testid="ic-dismiss-status" onClick={() => void dismissSuggested()}>
              Dismiss
            </button>
          </span>
        </div>
      )}
      <dl className="sb-facts">
        <dt>Status</dt>
        <dd>
          <select aria-label="Status" value={options.find((s) => s.toLowerCase() === status.toLowerCase()) ?? ""} onChange={(e) => void write({ status: e.target.value }, { status: e.target.value }, `Setting status to ${words(e.target.value)}`)}>
            {!status && <option value="">Not set</option>}
            {options.map((s) => (
              <option key={s} value={s}>
                {words(s)}
              </option>
            ))}
          </select>
        </dd>
        {card.role === "work" && (
          <>
            <dt>Step</dt>
            <dd>
              <div className="sb-seq-row">
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  className="sb-seq-input"
                  aria-label="Step order"
                  data-testid="ic-feature-sequence"
                  placeholder="Auto"
                  value={seqDraft}
                  onChange={(e) => {
                    setSeqDraft(e.target.value);
                    if (seqErr) setSeqErr(null);
                  }}
                  onBlur={() => void commitSeq()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void commitSeq();
                    }
                    if (e.key === "Escape") {
                      setSeqDraft(currentSeq);
                      setSeqErr(null);
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                />
                {currentSeq && (
                  <button
                    type="button"
                    className="sb-unlink"
                    title="Clear step order"
                    aria-label="Clear step order"
                    data-testid="ic-clear-sequence"
                    onClick={() => void clearSeq()}
                  >
                    ×
                  </button>
                )}
              </div>
              {seqErr && <small className="sb-seq-err">{seqErr}</small>}
            </dd>
          </>
        )}
        {dueKey && (
          <>
            <dt>Due</dt>
            <dd>
              <input type="date" aria-label="Due date" value={due ? due.toISOString().slice(0, 10) : ""} onChange={(e) => void write({ due: e.target.value }, { [dueKey]: e.target.value }, "Setting the date")} />
            </dd>
          </>
        )}
        <dt>Blocked</dt>
        <dd>
          <label className="sb-check">
            <input type="checkbox" checked={blocked} onChange={(e) => void (e.target.checked ? write({ blocked: true }, { [roles.blocked]: true }, "Marking it blocked") : write({ blocked: false }, { [roles.blocked]: false, [roles.blockedReason]: "" }, "Clearing blocked"))} />
            {blocked ? "Yes" : "No"}
          </label>
        </dd>
        {created && (
          <>
            <dt>Written</dt>
            <dd>
              {shortDay(created)}
              {authorName(authorOf(card.props)) ? <> · <Byline author={authorOf(card.props)} /></> : ""}
            </dd>
          </>
        )}
        {completed && (
          <>
            <dt>Done</dt>
            <dd>{shortDay(completed)}</dd>
          </>
        )}
      </dl>
      {blocked && <Editable long className="sb-edit-text" label="Why it is blocked" value={str(p[roles.blockedReason])} placeholder="Say what blocks it" onSave={(r) => void write({ blocked: true, reason: r }, { [roles.blockedReason]: r }, "Saving why it is blocked")} />}
    </>
  );
}

/** Prerequisites ("Depends on") and dependents ("Blocks") for a picked Feature card:
 *  shows waiting status when any prerequisite is not done, allows adding/removing prerequisites
 *  within the same initiative (preventing self-links and cycles), and jumps to any linked feature. */
export function DependenciesPanel({
  card,
  plan,
  act,
  onJump,
}: {
  card: Card;
  plan: Plan;
  act: Act;
  onJump: (id: string) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setPickerOpen(false);
    setSearch("");
    setBusyId(null);
  }, [card.id]);

  const deps = plan.deps[card.id] ?? [];
  const blocks = plan.blocks[card.id] ?? [];
  const unfinished = waitingOn(plan, card.id);
  const waiting = isWaiting(plan, card.id);
  const myParent = plan.parent[card.id];
  const depSet = useMemo(() => new Set(deps), [deps]);

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = initiativeWorkIds(plan, card.id).filter((id) => id !== card.id);
    // Same-milestone features first, then other milestones in milestone order.
    const sorted = [...all].sort((a, b) => {
      const sa = plan.parent[a] === myParent ? 0 : 1;
      const sb = plan.parent[b] === myParent ? 0 : 1;
      return sa - sb;
    });
    return sorted
      .map((id) => {
        const c = plan.cards[id]!;
        const ms = milestoneTag(plan, id);
        const msTitle = plan.parent[id] ? plan.cards[plan.parent[id]!]?.title ?? "" : "";
        const already = depSet.has(id);
        const cycle = !already && wouldCreateCycle(plan, card.id, id);
        return { id, card: c, ms, msTitle, cross: plan.parent[id] !== myParent, already, cycle };
      })
      .filter((item) => {
        if (!q) return true;
        return item.card.title.toLowerCase().includes(q) || (item.ms?.toLowerCase().includes(q) ?? false) || item.msTitle.toLowerCase().includes(q);
      });
  }, [plan, card.id, myParent, depSet, search]);

  const addDep = async (targetId: string, targetTitle: string) => {
    if (busyId) return;
    setBusyId(targetId);
    try {
      const done = await act(addDepRequest(card.id, targetId), `Adding prerequisite "${targetTitle}"`);
      if (done) {
        setSearch("");
        setPickerOpen(false);
      }
    } finally {
      setBusyId(null);
    }
  };

  const removeDep = async (targetId: string, targetTitle: string) => {
    if (busyId) return;
    setBusyId(targetId);
    try {
      await act(removeDepRequest(card.id, targetId), `Removing prerequisite "${targetTitle}"`);
    } finally {
      setBusyId(null);
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") setPickerOpen(false);
  };

  const stateLabel = (s: Card["state"]) => (s === "done" ? "Done" : s === "prog" ? "In progress" : s === "block" ? "Blocked" : "Not started");

  return (
    <div className="sb-deps-panel" data-testid="ic-deps-panel">
      {waiting && (
        <div className="sb-wait-banner" data-testid="ic-waiting-banner">
          <i className="sb-wait-dot" aria-hidden="true" />
          <span>
            {unfinished.length === 1
              ? <>Waiting on <strong>{plan.cards[unfinished[0]!]?.title}</strong></>
              : <>Waiting on <strong>{unfinished.length} unfinished prerequisites</strong></>}
          </span>
        </div>
      )}

      <div className="sb-deps-sec">
        <span className="sb-meta">Depends on{deps.length > 0 ? ` · ${deps.length}` : ""}</span>
        {deps.length > 0 && (
          <ul className="sb-kids sb-work-list" data-testid="ic-depends-on-list">
            {deps.map((id) => {
              const target = plan.cards[id];
              if (!target) return null;
              const cross = plan.parent[id] !== myParent;
              const tag = cross ? milestoneTag(plan, id) : null;
              const seqNum = typeof target.props["sequence"] === "number" ? `#${target.seq}` : "";
              return (
                <li key={id} data-testid="ic-dep-item">
                  <i className={`sb-dot sb-s-${target.state}`} title={stateLabel(target.state)} />
                  <span className="sb-work-item">
                    <span className="sb-work-main">
                      <button type="button" className="sb-link" onClick={() => onJump(id)}>
                        {target.title}
                      </button>
                      {(tag || seqNum) && (
                        <small className="sb-dep-ms">
                          {tag}
                          {tag && seqNum ? " " : ""}
                          {seqNum}
                        </small>
                      )}
                    </span>
                    <button
                      type="button"
                      className="sb-unlink"
                      aria-label={`Remove prerequisite ${target.title}`}
                      title="Remove prerequisite"
                      data-testid="ic-remove-dep"
                      disabled={busyId === id}
                      onClick={() => void removeDep(id, target.title)}
                    >
                      ×
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="sb-link-wrap">
          {!pickerOpen ? (
            <button
              type="button"
              className="sb-btn sb-small"
              data-testid="ic-add-dep-btn"
              onClick={() => setPickerOpen(true)}
            >
              + Add prerequisite
            </button>
          ) : (
            <div className="sb-link-picker" data-testid="ic-dep-picker">
              <div className="sb-link-picker-head">
                <input
                  type="search"
                  autoFocus
                  aria-label="Search features in this initiative"
                  data-testid="ic-dep-search"
                  placeholder="Search features in this initiative…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={onSearchKey}
                />
                <button type="button" className="sb-unlink" aria-label="Close prerequisite picker" onClick={() => setPickerOpen(false)}>
                  ×
                </button>
              </div>
              <div className="sb-link-results">
                {candidates.length === 0 ? (
                  <small className="sb-quiet">No matching features in this initiative.</small>
                ) : (
                  candidates.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="sb-link-option"
                      data-testid="ic-dep-option"
                      disabled={item.already || item.cycle || busyId === item.id}
                      title={
                        item.already
                          ? "Already a prerequisite"
                          : item.cycle
                            ? "Cannot add: would create a circular dependency"
                            : item.cross && item.msTitle
                              ? `In ${item.msTitle}`
                              : undefined
                      }
                      onClick={() => void addDep(item.id, item.card.title)}
                    >
                      <i className={`sb-dot sb-s-${item.card.state}`} />
                      <span className="sb-link-option-title">{item.card.title}</span>
                      <small className="sb-quiet">
                        {item.already ? "Added" : item.cycle ? "Cycle" : item.cross && item.ms ? item.ms : ""}
                      </small>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {blocks.length > 0 && (
        <div className="sb-deps-sec">
          <span className="sb-meta">Blocks · {blocks.length}</span>
          <ul className="sb-kids sb-work-list" data-testid="ic-blocks-list">
            {blocks.map((id) => {
              const dep = plan.cards[id];
              if (!dep) return null;
              const cross = plan.parent[id] !== myParent;
              const tag = cross ? milestoneTag(plan, id) : null;
              return (
                <li key={id} data-testid="ic-blocks-item">
                  <i className={`sb-dot sb-s-${dep.state}`} title={stateLabel(dep.state)} />
                  <span className="sb-work-item">
                    <span className="sb-work-main">
                      <button type="button" className="sb-link" onClick={() => onJump(id)}>
                        {dep.title}
                      </button>
                      {tag && <small className="sb-dep-ms">{tag}</small>}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

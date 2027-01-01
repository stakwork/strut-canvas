// What the graph holds on a picked card, and a person's hand on it: press a
// line to rewrite it, pick a status, set a date, set feature step order or
// dependencies, mark it blocked. Each change is one `ops` run on the card's
// own node, as the viewer; what was typed stays on screen until the plan is
// read again.
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useHost } from "@strut/kit";
import { shouldSubmitTextarea } from "../lib/keyboard";
import {
  actionRequiredOf,
  addDepRequest,
  editRequest,
  initiativeWorkIds,
  isCompletionMilestone,
  isWaiting,
  milestoneTag,
  removeDepRequest,
  setOwnerRequest,
  stateOf,
  waitingOn,
  wouldCreateCycle,
  type Card,
  type Fact,
  type FeatureAction,
  type OpsInput,
  type Plan,
  type Roles,
} from "../lib/plan";
import type { OwnerRef, PersonProfile } from "../lib/schematic";
import { suggestionDiffers, type CardArtifact, type CardJob, type CardLink, type CardWork, type SuggestedStatus } from "../lib/read";
import { artifactKindLabel, artifactReactKey, curateArtifacts } from "../lib/artifacts";
import type { Architecture } from "../lib/why";
import { fontOf } from "../lib/font";
import { authorName, authorOf } from "../lib/author";
import { breadcrumbsForCard, countCardWork, statusTone, tabsForCard, type DetailsTabId } from "../lib/details";
import { ArtifactIcon } from "./ArtifactPreviewModal";
import { Byline } from "./Byline";
import { BuildPanel } from "./Build";
import { LinkedText } from "./CanvasRef";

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

/** Compact Owner selector chip for an Initiative (Person -[:OWNS]-> Initiative). */
export function OwnerPicker({
  initiativeId,
  owners,
  people,
  act,
}: {
  initiativeId: string;
  owners?: readonly OwnerRef[];
  people?: readonly PersonProfile[];
  act: Act;
}) {
  const storedOwnerId = owners?.[0]?.personId ?? "";
  const [ownerDraft, setOwnerDraft] = useState<string | null>(null);
  useEffect(() => {
    setOwnerDraft(null);
  }, [initiativeId, storedOwnerId]);
  const activeOwnerId = ownerDraft ?? storedOwnerId;
  const ownerOptions = useMemo(() => {
    const byId = new Map<string, { personId: string; label: string }>();
    for (const person of people ?? []) {
      if (!person.personId) continue;
      const label = (person.name || person.actor || person.personId).trim();
      if (!label) continue;
      byId.set(person.personId, { personId: person.personId, label });
    }
    for (const o of owners ?? []) {
      if (!o.personId || byId.has(o.personId)) continue;
      const label = (o.personName || o.actor || o.personId).trim();
      if (label) byId.set(o.personId, { personId: o.personId, label });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [people, owners]);

  return (
    <label className={`sb-da-chip sb-da-owner${activeOwnerId ? " sb-da-owner-set" : ""}`} title="Initiative owner">
      <span>Owner</span>
      <select
        aria-label="Owner"
        data-testid="ic-initiative-owner"
        value={activeOwnerId}
        onChange={(e) => {
          const nextId = e.target.value;
          const nextPerson = ownerOptions.find((o) => o.personId === nextId);
          const prev = ownerDraft;
          setOwnerDraft(nextId);
          void act(
            setOwnerRequest(initiativeId, nextId),
            nextPerson ? `Setting owner to ${nextPerson.label}` : "Clearing owner",
          ).then((ok) => {
            if (!ok) setOwnerDraft(prev);
          });
        }}
      >
        <option value="">Unassigned</option>
        {ownerOptions.map((o) => (
          <option key={o.personId} value={o.personId}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A line of text a person rewrites in place: press it, type, Enter (⌘Enter on a long one; Shift+Return inserts a newline) or click away to keep, Escape to drop. */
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
    if (long && value) {
      return (
        <div
          role="button"
          tabIndex={0}
          className={`sb-edit ${cls}`}
          aria-label={`${label}: press to edit`}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a, [role='link']")) return;
            setDraft(value);
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setDraft(value);
            }
          }}
        >
          <LinkedText text={value} />
        </div>
      );
    }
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
    if (shouldSubmitTextarea(e, long ? "mod-enter" : "enter")) {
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
              {suggested.reason ? <span className="sb-suggest-why"> — <LinkedText text={suggested.reason} /></span> : null}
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

/** Redesigned right-hand Details panel (Direction A — Compact Header + Tabs):
 *  - Pinned header with single-line breadcrumb, top-right overflow menu (⋯), editable title, and inline Status / Step / Blocked pill strip
 *  - Three focused tabs with live counts (Overview, Work, Dependencies on Features; Overview, Milestones/Features, Work on Initiatives/Milestones)
 *  - Quiet provenance footer pinned at the bottom */
export function CardDetailsPanel({
  card,
  plan,
  roles,
  act,
  initiativeId,
  activeGoal,
  trail,
  trailBackLabel,
  onGoBack,
  onNav,
  onJump,
  onOpenInitiative,
  sheet,
  onToggleWhy,
  brief,
  requirements,
  architecture,
  questions,
  producedByBrainstorms,
  linkedClaims,
  workingJob,
  onOpenJob,
  suggested,
  onDismissLive,
  onDecideProposal,
  work,
  jobs,
  links,
  artifacts,
  workLoading,
  onPreviewArtifact,
  fromCall,
  onAddChild,
  onAddParallelTrack,
  onStartBrainstorm,
  onAddClaim,
  onSelectClaim,
  onDismissQuestion,
  onUndismissQuestion,
  onDelete,
  stateWord,
  zIndex,
  onFocusOverlay,
  tab: controlledTab,
  onTabChange,
  showArch: controlledShowArch,
  onShowArchChange,
  owners,
  people,
  childActions,
}: {
  card: Card;
  plan: Plan;
  roles: Roles;
  act: Act;
  initiativeId: string | null;
  activeGoal: string | null;
  trail: string[];
  trailBackLabel?: string;
  onGoBack: () => void;
  onNav: (id: string) => void;
  onJump: (id: string) => void;
  onOpenInitiative: (id: string) => void;
  sheet: boolean;
  onToggleWhy?: () => void;
  brief?: string;
  requirements?: { id: string; text: string }[];
  architecture?: Architecture;
  questions?: { id: string; text: string; open: boolean; dismissed?: boolean }[];
  producedByBrainstorms?: { id: string; text: string; open: boolean; dismissed?: boolean }[];
  linkedClaims?: { id: string; text: string }[];
  workingJob?: { job: string; title: string } | null;
  onOpenJob: (job: string) => void;
  suggested?: SuggestedStatus | null;
  onDismissLive?: (status: string) => void;
  onDecideProposal?: (proposalId: string, decision: "accept" | "reject") => void;
  work?: CardWork;
  jobs: CardJob[];
  links: CardLink[];
  artifacts?: CardArtifact[];
  workLoading?: boolean;
  onPreviewArtifact?: (artifact: CardArtifact) => void;
  fromCall?: ReactNode;
  onAddChild?: (role: "group" | "work", parent: Card) => void;
  onAddParallelTrack?: (milestone: Card) => void;
  onStartBrainstorm: (card: Card) => void;
  onAddClaim?: (card: Card) => void;
  onSelectClaim?: (claimId: string) => void;
  onDismissQuestion?: (questionId: string) => void;
  onUndismissQuestion?: (questionId: string) => void;
  onDelete: (card: Card) => void;
  stateWord: Record<Card["state"], string>;
  zIndex?: number;
  onFocusOverlay?: () => void;
  tab?: DetailsTabId;
  onTabChange?: (tab: DetailsTabId) => void;
  showArch?: boolean;
  onShowArchChange?: (show: boolean) => void;
  owners?: readonly OwnerRef[];
  people?: readonly PersonProfile[];
  childActions?: Array<{ id: string; title: string; action: FeatureAction }>;
}) {
  const [typed, setTyped] = useState<Record<string, unknown>>({});
  const [busySuggest, setBusySuggest] = useState(false);
  const storedSeq = typeof card.props["sequence"] === "number" && Number.isFinite(card.props["sequence"]) ? String(card.props["sequence"]) : "";
  const [seqDraft, setSeqDraft] = useState(storedSeq);
  const [seqErr, setSeqErr] = useState<string | null>(null);
  const storedTrack = typeof card.props["track"] === "string" ? card.props["track"].trim() : "";
  const [trackDraft, setTrackDraft] = useState(storedTrack);
  const [internalTab, setInternalTab] = useState<DetailsTabId>(controlledTab ?? "overview");
  const host = useHost();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showActionDetails, setShowActionDetails] = useState(false);
  const [internalShowArch, setInternalShowArch] = useState(controlledShowArch ?? false);
  const tab = controlledTab ?? internalTab;
  const setTab = (next: DetailsTabId) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const showArch = controlledShowArch ?? internalShowArch;
  const setShowArch = (next: boolean | ((v: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(showArch) : next;
    setInternalShowArch(resolved);
    onShowArchChange?.(resolved);
  };
  const keepDepsTabRef = useRef(false);
  const prevCardIdRef = useRef(card.id);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTyped({});
    setBusySuggest(false);
    setSeqDraft(storedSeq);
    setSeqErr(null);
    setTrackDraft(storedTrack);
  }, [card.id, card.props, storedSeq, storedTrack]);

  useEffect(() => {
    if (prevCardIdRef.current === card.id) return;
    prevCardIdRef.current = card.id;
    setMenuOpen(false);
    setShowActionDetails(false);
    setShowArch(false);
    if (keepDepsTabRef.current && card.role === "work") {
      keepDepsTabRef.current = false;
      setTab("deps");
    } else {
      keepDepsTabRef.current = false;
      setTab("overview");
    }
  }, [card.id, card.role]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const p = { ...card.props, ...typed };
  const actionReq = useMemo(() => actionRequiredOf({ ...card, props: p }, work, !!workingJob), [card, p, work, workingJob]);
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
  const tone = statusTone(status, blocked);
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

  const crumbs = useMemo(() => breadcrumbsForCard(card, plan, initiativeId), [card, plan, initiativeId]);
  const curatedArtifacts = useMemo(() => curateArtifacts(artifacts ?? work?.artifacts ?? []), [artifacts, work?.artifacts]);
  const workCounts = useMemo(
    () => countCardWork(work, jobs, links, curatedArtifacts.items.length),
    [work, jobs, links, curatedArtifacts.items.length],
  );
  const tabs = useMemo(() => tabsForCard(card, plan, workCounts.total), [card, plan, workCounts.total]);
  const depCount = (plan.deps[card.id]?.length ?? 0) + (plan.blocks[card.id]?.length ?? 0);
  const childIds = plan.kids[card.id] ?? [];
  const waiting = card.role === "work" && isWaiting(plan, card.id);
  const unfinished = waiting ? waitingOn(plan, card.id) : [];
  const author = authorOf(card.props);
  const hasAuthor = !!authorName(author);
  const isCompletion = card.role === "group" && (str(p["kind"]).toLowerCase() === "completion" || (p["kind"] === undefined && isCompletionMilestone(card)));
  const roleLabel = card.role === "goal" ? "Initiative" : card.role === "group" ? (isCompletion ? "Completion" : "Milestone") : "Feature";

  const handleDepJump = (targetId: string) => {
    keepDepsTabRef.current = true;
    onJump(targetId);
  };

  const hasFooter = !!(created || completed || hasAuthor || fromCall);

  return (
    <div
      className="sb-detail sb-detail-a"
      data-testid="ic-detail-panel"
      style={zIndex !== undefined ? { zIndex } : undefined}
      onPointerDownCapture={onFocusOverlay}
    >
      <div className="sb-da-head">
        <div className="sb-da-topbar">
          <nav className="sb-da-crumbs" aria-label="Card path">
            {trail.length > 0 && (
              <button
                type="button"
                className="sb-da-back"
                title={trailBackLabel ? `Back to ${trailBackLabel}` : "Back"}
                aria-label={trailBackLabel ? `Back to ${trailBackLabel}` : "Back"}
                onClick={onGoBack}
              >
                ←
              </button>
            )}
            {crumbs.length > 0 ? (
              crumbs.map((c, idx) => (
                <Fragment key={c.id}>
                  {idx > 0 && <span className="sb-da-sep" aria-hidden="true">/</span>}
                  <button
                    type="button"
                    className="sb-da-crumb"
                    data-testid={`ic-crumb-${c.kind}`}
                    title={c.title}
                    onClick={() => onNav(c.id)}
                  >
                    {c.title}
                  </button>
                </Fragment>
              ))
            ) : (
              <span className="sb-da-role">{roleLabel}</span>
            )}
          </nav>

          <div className="sb-da-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="sb-da-more"
              data-testid="ic-detail-more"
              aria-label="More actions"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              ⋯
            </button>
            {menuOpen && (
              <div className="sb-da-menu" role="menu" data-testid="ic-detail-menu">
                {card.role === "goal" && onAddChild && (
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onAddChild("group", card); }}>
                    + Milestone
                  </button>
                )}
                {card.role === "group" && onAddChild && (
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onAddChild("work", card); }}>
                    + Feature
                  </button>
                )}
                {(card.role === "group" || card.role === "goal") && onAddParallelTrack && (
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onAddParallelTrack(card); }}>
                    Parallel tracks…
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onStartBrainstorm(card); }}>
                  Start brainstorm
                </button>
                {onAddClaim && (
                  <button type="button" role="menuitem" data-testid="ic-detail-add-claim" onClick={() => { setMenuOpen(false); onAddClaim(card); }}>
                    Add linked claim
                  </button>
                )}
                <div className="sb-da-menu-sep" />
                <button type="button" role="menuitem" className="sb-da-danger" onClick={() => { setMenuOpen(false); onDelete(card); }}>
                  Delete
                </button>
              </div>
            )}
          </div>
        </div>

        <Editable
          hand={fontOf("plan", card.by) === "hand"}
          className="sb-edit-title"
          label="Title"
          value={str(p["name"]) || card.title}
          placeholder="Untitled"
          onSave={(name) => name && void write({ name }, { name }, "Renaming")}
        />

        <div className="sb-da-props">
          <span className={`sb-da-status sb-da-tone-${tone}`}>
            <i className={`sb-dot sb-s-${tone}`} aria-hidden="true" />
            <select
              aria-label="Status"
              value={options.find((s) => s.toLowerCase() === status.toLowerCase()) ?? ""}
              onChange={(e) => void write({ status: e.target.value }, { status: e.target.value }, `Setting status to ${words(e.target.value)}`)}
            >
              {!status && <option value="">Not set</option>}
              {options.map((s) => (
                <option key={s} value={s}>
                  {words(s)}
                </option>
              ))}
            </select>
          </span>

          {card.role === "goal" && (
            <OwnerPicker initiativeId={card.id} owners={owners} people={people} act={act} />
          )}

          {card.role === "work" && (
            <label className="sb-da-chip sb-da-step" title="Step order">
              <span>Step</span>
              <input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                className="sb-da-step-input"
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
                  className="sb-da-chip-x"
                  title="Clear step order"
                  aria-label="Clear step order"
                  data-testid="ic-clear-sequence"
                  onClick={(e) => { e.preventDefault(); void clearSeq(); }}
                >
                  ×
                </button>
              )}
            </label>
          )}

          {card.role === "group" && (
            <label className={`sb-da-chip sb-da-kind${isCompletion ? " sb-da-kind-completion" : ""}`} title="Milestone type">
              <span>Type</span>
              <select
                aria-label="Milestone type"
                data-testid="ic-milestone-kind"
                value={isCompletion ? "completion" : ""}
                onChange={(e) => {
                  const next = e.target.value;
                  void write(
                    { kind: next },
                    { kind: next || undefined },
                    next === "completion" ? "Marking as Completion milestone" : "Setting as standard milestone",
                  );
                }}
              >
                <option value="">Milestone</option>
                <option value="completion">Completion</option>
              </select>
            </label>
          )}

          {card.role === "group" && !isCompletion && (
            <label className="sb-da-chip sb-da-track" title="Track name (shown over the edge from the parent milestone)">
              <span>Track</span>
              <input
                type="text"
                className="sb-da-track-input"
                aria-label="Track name"
                data-testid="ic-milestone-track"
                placeholder="Main road"
                value={trackDraft}
                onChange={(e) => setTrackDraft(e.target.value)}
                onBlur={() => {
                  const next = trackDraft.trim();
                  if (next !== storedTrack) void write({ track: next }, { track: next }, next ? `Naming track "${next}"` : "Clearing track");
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const next = trackDraft.trim();
                    if (next !== storedTrack) void write({ track: next }, { track: next }, next ? `Naming track "${next}"` : "Clearing track");
                    (e.target as HTMLInputElement).blur();
                  }
                  if (e.key === "Escape") {
                    setTrackDraft(storedTrack);
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
            </label>
          )}

          {dueKey && (
            <label className="sb-da-chip sb-da-due" title="Due date">
              <span>Due</span>
              <input
                type="date"
                aria-label="Due date"
                value={due ? due.toISOString().slice(0, 10) : ""}
                onChange={(e) => void write({ due: e.target.value }, { [dueKey]: e.target.value }, "Setting the date")}
              />
            </label>
          )}

          <button
            type="button"
            className={`sb-da-chip${blocked ? " sb-da-chip-on" : ""}`}
            aria-pressed={blocked}
            data-testid="ic-toggle-blocked"
            onClick={() =>
              void (blocked
                ? write({ blocked: false }, { [roles.blocked]: false, [roles.blockedReason]: "" }, "Clearing blocked")
                : write({ blocked: true }, { [roles.blocked]: true }, "Marking it blocked"))
            }
          >
            <i className={`sb-dot${blocked ? " sb-s-block" : ""}`} aria-hidden="true" />
            {blocked ? "Blocked" : "Not blocked"}
          </button>
        </div>

        {seqErr && <small className="sb-seq-err">{seqErr}</small>}

        {card.pencilEdit && onDecideProposal && (
          <div className="sb-pencil-box">
            <p><LinkedText text={card.pencilEdit.title} /></p>
            <span className="sb-row-btns">
              <button type="button" className="sb-btn sb-small" onClick={() => onDecideProposal(card.pencilEdit!.proposalId, "accept")}>
                Accept
              </button>
              <button type="button" className="sb-btn sb-small" onClick={() => onDecideProposal(card.pencilEdit!.proposalId, "reject")}>
                Reject
              </button>
            </span>
          </div>
        )}
      </div>

      <div className="sb-da-tabs" role="tablist" aria-label="Details sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="sb-da-tab"
            aria-selected={tab === t.id}
            data-testid={`ic-tab-${t.id}`}
            onClick={() => setTab(t.id)}
          >
            <span>{t.label}</span>
            {typeof t.count === "number" && <span className="sb-da-count">{t.count}</span>}
          </button>
        ))}
      </div>

      <div className="sb-da-scroll">
        <div className="sb-da-body">
          {tab === "overview" && (
            <>
              {actionReq && (
                <div className="sb-action-callout" data-testid="ic-action-required-callout">
                  <div className="sb-action-callout-head">
                    <span className="sb-action-eyebrow">
                      <i className="sb-action-dot" aria-hidden="true" />
                      Action required
                    </span>
                    {actionReq.source !== "pr" && (
                      <button
                        type="button"
                        className="sb-da-inline-btn"
                        data-testid="ic-action-required-clear"
                        title="Clear action required"
                        onClick={() => void write({ action_required: "" }, { action_required: "" }, "Clearing action required")}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="sb-action-summary">
                    <LinkedText text={actionReq.action} />
                  </p>
                  {actionReq.why && (
                    <p className="sb-action-why">
                      <LinkedText text={actionReq.why} />
                    </p>
                  )}
                  {actionReq.details && (
                    <div className="sb-action-details-wrap">
                      <button
                        type="button"
                        className="sb-action-toggle"
                        aria-expanded={showActionDetails}
                        data-testid="ic-action-required-details-toggle"
                        onClick={() => setShowActionDetails((v) => !v)}
                      >
                        {showActionDetails ? "Hide parameters" : "Show parameters"}
                      </button>
                      {showActionDetails && (
                        <pre className="sb-action-details" data-testid="ic-action-required-details">
                          {actionReq.details}
                        </pre>
                      )}
                    </div>
                  )}
                  {actionReq.source === "pr" && actionReq.prs && actionReq.prs.length > 1 ? (
                    <div className="sb-action-footer">
                      {actionReq.prs.map((pr, idx) =>
                        pr.url ? (
                          <a
                            key={`${pr.url}-${idx}`}
                            href={pr.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sb-btn sb-small sb-action-btn"
                            data-testid="ic-action-required-link"
                            onClick={(e) => {
                              e.preventDefault();
                              void host.openLink(pr.url!);
                            }}
                          >
                            <span>{pr.label}</span>
                            <span aria-hidden="true">↗</span>
                          </a>
                        ) : null,
                      )}
                    </div>
                  ) : actionReq.url ? (
                    <div className="sb-action-footer">
                      {/^https?:\/\//i.test(actionReq.url) ? (
                        <a
                          href={actionReq.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sb-btn sb-small sb-action-btn"
                          data-testid="ic-action-required-link"
                          onClick={(e) => {
                            e.preventDefault();
                            void host.openLink(actionReq.url!);
                          }}
                        >
                          <span>{actionReq.label || "Open"}</span>
                          <span aria-hidden="true">↗</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          className="sb-btn sb-small sb-action-btn"
                          data-testid="ic-action-required-link"
                          onClick={() => void host.openLink(actionReq.url!)}
                        >
                          <span>{actionReq.label || "Open"}</span>
                          <span aria-hidden="true">↗</span>
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              {!actionReq && card.role !== "work" && card.state !== "done" && card.status !== "dropped" && childActions && childActions.length > 0 && (
                <div className="sb-action-callout" data-testid="ic-action-required-callout">
                  <div className="sb-action-callout-head">
                    <span className="sb-action-eyebrow">
                      <i className="sb-action-dot" aria-hidden="true" />
                      {childActions.length === 1 ? "Action required" : `Action required · ${childActions.length}`}
                    </span>
                  </div>
                  <p className="sb-action-why">
                    {childActions.length === 1
                      ? "Automated work is complete on 1 feature and needs your action."
                      : `Automated work is complete on ${childActions.length} features and needs your action.`}
                  </p>
                  <div className="sb-action-child-list">
                    {childActions.map((item) => (
                      <div key={item.id} className="sb-action-child-row">
                        <button
                          type="button"
                          className="sb-action-child-btn"
                          onClick={() => onJump(item.id)}
                        >
                          <span className="sb-action-child-title">{item.title}</span>
                          <span className="sb-action-child-sub">{item.action.action}</span>
                        </button>
                        {item.action.url && (
                          <button
                            type="button"
                            className="sb-btn sb-small sb-action-btn"
                            title={item.action.label || "Open"}
                            onClick={() => void host.openLink(item.action.url!)}
                          >
                            <span>{item.action.label || "Open"}</span>
                            <span aria-hidden="true">↗</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <Editable
                long
                className="sb-edit-text"
                label={isCompletion ? "Achievement" : "Description"}
                value={str(p[roles.description])}
                placeholder={isCompletion ? "Briefly describe what makes this done — e.g. an app, concrete change or code, a plan, or a video" : "Add a description"}
                onSave={(description) => void write({ description }, { [roles.description]: description }, "Saving the description")}
              />

              {blocked && (
                <div className="sb-da-block-box">
                  <Editable
                    long
                    className="sb-edit-text"
                    label="Why it is blocked"
                    value={str(p[roles.blockedReason])}
                    placeholder="Say what blocks it"
                    onSave={(r) => void write({ blocked: true, reason: r }, { [roles.blockedReason]: r }, "Saving why it is blocked")}
                  />
                </div>
              )}

              {showSuggested && (
                <div className="sb-suggest" data-testid="ic-suggested-status">
                  <div className="sb-suggest-head">
                    <i className={`sb-dot sb-s-${stateOf(suggested.status, suggested.status === "blocked")}`} />
                    <span>
                      <strong>Suggested: {words(suggested.status)}</strong>
                      {suggested.reason ? <span className="sb-suggest-why"> — <LinkedText text={suggested.reason} /></span> : null}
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

              {waiting && (
                <button type="button" className="sb-wait-banner sb-da-wait-btn" data-testid="ic-waiting-banner" onClick={() => setTab("deps")}>
                  <i className="sb-wait-dot" aria-hidden="true" />
                  <span>
                    {unfinished.length === 1
                      ? <>Waiting on <strong>{plan.cards[unfinished[0]!]?.title}</strong></>
                      : <>Waiting on <strong>{unfinished.length} unfinished prerequisites</strong></>}
                  </span>
                </button>
              )}

              {workingJob && (
                <button type="button" className="sb-link sb-need" onClick={() => onOpenJob(workingJob.job)}>
                  Working now: {workingJob.title}
                </button>
              )}

              {card.role === "goal" && brief && <p className="sb-brief"><LinkedText text={brief} /></p>}

              {(card.role === "goal" || card.role === "group" || (!activeGoal && initiativeId)) && (
                <div className="sb-row-btns">
                  {card.role === "goal" && !activeGoal && (
                    <button type="button" className="sb-btn sb-primary sb-small" onClick={() => onOpenInitiative(card.id)}>
                      Open its map
                    </button>
                  )}
                  {card.role === "goal" && activeGoal === card.id && onToggleWhy && (
                    <button type="button" className="sb-btn sb-small" onClick={onToggleWhy}>
                      {sheet ? "Close why" : "Why: brief, stories, requirements"}
                    </button>
                  )}
                  {card.role !== "goal" && !activeGoal && initiativeId && (
                    <button type="button" className="sb-btn sb-small" onClick={() => onOpenInitiative(initiativeId)}>
                      Open its initiative
                    </button>
                  )}
                  {card.role === "goal" && onAddChild && (
                    <button type="button" className="sb-btn sb-small" onClick={() => onAddChild("group", card)}>
                      + Milestone
                    </button>
                  )}
                  {card.role === "group" && onAddChild && (
                    <button type="button" className="sb-btn sb-small" onClick={() => onAddChild("work", card)}>
                      + Feature
                    </button>
                  )}
                </div>
              )}

              {card.role === "work" && requirements && requirements.length > 0 && (
                <div className="sb-da-sec">
                  <span className="sb-meta">What it is for</span>
                  {requirements.map((r) => (
                    <p key={r.id} className="sb-for">
                      <LinkedText text={r.text} />
                    </p>
                  ))}
                </div>
              )}

              {architecture && (
                <div className="sb-da-sec">
                  <div className="sb-da-sec-head">
                    <span className="sb-meta">Architecture</span>
                    <button type="button" className="sb-da-inline-btn" onClick={() => setShowArch((v) => !v)}>
                      {showArch ? "Hide" : "Show"}
                    </button>
                  </div>
                  <button type="button" className="sb-link" onClick={() => setShowArch((v) => !v)}>
                    {architecture.name}
                  </button>
                  {showArch && architecture.description && <p className="ic-pre"><LinkedText text={architecture.description} /></p>}
                  {showArch && architecture.diagram && <pre className="ic-diagram">{architecture.diagram}</pre>}
                </div>
              )}

              {producedByBrainstorms && producedByBrainstorms.length > 0 && (
                <div className="sb-da-sec" data-testid="ic-produced-by-brainstorm">
                  <span className="sb-meta">Produced by brainstorm</span>
                  {producedByBrainstorms.map((q) => (
                    <button key={q.id} type="button" className="bs-detail-pill-link" onClick={() => onNav(q.id)}>
                      <i className={`sb-dot ${q.open ? "sb-s-block" : "sb-s-done"}`} aria-hidden="true" />
                      <span>{q.text}</span>
                      <span className="bs-detail-open-hint">Open ›</span>
                    </button>
                  ))}
                </div>
              )}

              {curatedArtifacts.items.length > 0 && (
                <div className="sb-da-sec" data-testid="ic-overview-artifacts">
                  <span className="sb-meta">Deliverables · {curatedArtifacts.items.length}</span>
                  {curatedArtifacts.items.map((a) => (
                    <button
                      key={artifactReactKey(a)}
                      type="button"
                      className="art-detail-link"
                      data-testid="ic-overview-artifact"
                      title={a.summary ?? a.title}
                      onClick={() => onPreviewArtifact?.(a)}
                    >
                      <span className="art-detail-ico">
                        <ArtifactIcon artifact={a} />
                      </span>
                      <span className="art-detail-title">{a.title}</span>
                      <span className="art-detail-kind">{artifactKindLabel(a)}</span>
                    </button>
                  ))}
                </div>
              )}

              {linkedClaims && linkedClaims.length > 0 && (
                <div className="sb-da-sec" data-testid="ic-detail-claims">
                  <span className="sb-meta">Claims · {linkedClaims.length}</span>
                  {linkedClaims.map((cl) => (
                    <button
                      key={cl.id}
                      type="button"
                      className="bs-detail-pill-link cl-detail-pill"
                      onClick={() => onSelectClaim?.(cl.id)}
                    >
                      <span className="cl-chain-dot" aria-hidden="true" />
                      <span>{cl.text}</span>
                      <span className="bs-detail-open-hint">Open ›</span>
                    </button>
                  ))}
                </div>
              )}

              {questions && questions.length > 0 && (
                <div className="sb-da-sec">
                  <span className="sb-meta">Brainstorms here</span>
                  {questions.map((q) => (
                    <div key={q.id} className={`bs-detail-pill-row${q.dismissed ? " bs-detail-pill-dismissed" : ""}`}>
                      <button type="button" className="bs-detail-pill-link" onClick={() => onNav(q.id)}>
                        <i className={`sb-dot ${q.dismissed ? "sb-s-idle" : q.open ? "sb-s-block" : "sb-s-done"}`} aria-hidden="true" />
                        <span>{q.text}</span>
                        <span className="bs-detail-open-hint">{q.dismissed ? "Dismissed ›" : q.open ? "Open ›" : "Decided ›"}</span>
                      </button>
                      {q.dismissed
                        ? onUndismissQuestion && (
                            <button
                              type="button"
                              className="bs-micro-btn bs-detail-undo"
                              data-testid={`ic-detail-undo-q-${q.id}`}
                              title="Undo dismiss — restore decision"
                              aria-label={`Undo dismiss decision: ${q.text}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onUndismissQuestion(q.id);
                              }}
                            >
                              Undo
                            </button>
                          )
                        : onDismissQuestion && (
                            <button
                              type="button"
                              className="bs-micro-btn bs-detail-dismiss"
                              data-testid={`ic-detail-dismiss-q-${q.id}`}
                              title="Dismiss decision"
                              aria-label={`Dismiss decision: ${q.text}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDismissQuestion(q.id);
                              }}
                            >
                              Dismiss
                            </button>
                          )}
                    </div>
                  ))}
                </div>
              )}

              {card.role === "work" && (
                <div className="sb-da-quick">
                  <button type="button" className="sb-btn sb-small" onClick={() => setTab("deps")}>
                    {depCount} {depCount === 1 ? "dependency" : "dependencies"} →
                  </button>
                  <button type="button" className="sb-btn sb-small" onClick={() => setTab("work")}>
                    {workCounts.total} linked {workCounts.total === 1 ? "item" : "items"} →
                  </button>
                </div>
              )}
            </>
          )}

          {tab === "work" && (
            <BuildPanel
              card={card}
              work={work}
              jobs={jobs}
              links={links}
              artifacts={artifacts}
              loading={workLoading}
              act={act}
              onPreviewArtifact={onPreviewArtifact}
              architecture={architecture}
              hideArchitecture
            />
          )}

          {tab === "deps" && card.role === "work" && (
            <DependenciesPanel card={card} plan={plan} act={act} onJump={handleDepJump} />
          )}

          {tab === "children" && card.role !== "work" && (
            <div className="sb-da-sec">
              <div className="sb-da-sec-head">
                <span className="sb-meta">
                  {card.role === "goal" ? "Milestones" : "Features"} · {childIds.length}
                </span>
                {onAddChild && (
                  <button
                    type="button"
                    className="sb-da-inline-btn"
                    onClick={() => onAddChild(card.role === "goal" ? "group" : "work", card)}
                  >
                    {card.role === "goal" ? "+ Milestone" : "+ Feature"}
                  </button>
                )}
              </div>
              {childIds.length > 0 ? (
                <ul className="sb-kids">
                  {childIds.map((k) => {
                    const child = plan.cards[k];
                    if (!child) return null;
                    return (
                      <li key={k}>
                        <i className={`sb-dot sb-s-${child.state}`} title={stateWord[child.state]} />
                        <button type="button" className="sb-link" onClick={() => onJump(k)}>
                          {child.title}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="sb-quiet">No {card.role === "goal" ? "milestones" : "features"} yet.</p>
              )}
            </div>
          )}
        </div>
      </div>

      {hasFooter && (
        <div className="sb-da-foot" data-testid="ic-detail-footer">
          <div className="sb-da-foot-main">
            {hasAuthor && <Byline author={author} prefix="" />}
            {fromCall}
          </div>
          {(completed || created) && (
            <span className="sb-da-foot-date" title={created && completed ? `Written ${shortDay(created)} · Done ${shortDay(completed)}` : undefined}>
              {completed ? `Done ${shortDay(completed)}` : created ? shortDay(created) : ""}
            </span>
          )}
        </div>
      )}
    </div>
  );
}


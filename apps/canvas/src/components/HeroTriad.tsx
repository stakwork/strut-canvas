import { useEffect, useState } from "react";
import { heroTriadReasonLine, type PriorityInitiative } from "../lib/priority";
import type { Contributor } from "../lib/contributors";
import type { OwnerRef } from "../lib/schematic";
import { ContributorStack } from "./ContributorStack";

export interface HeroTriadProps {
  items: readonly PriorityInitiative[];
  inset: number;
  contributorsByGoal?: Record<string, readonly Contributor[]>;
  ownersByGoal?: Record<string, readonly OwnerRef[]>;
  onOpenInitiative: (goalId: string) => void;
  onOpenQuestion: (questionId: string) => void;
  onDismissQuestion?: (questionId: string) => void;
  onAskJamie: (goalId: string, prompt: string) => void;
  onCreateInitiative: (pt: { x: number; y: number }) => void;
  onFocusChange?: (goalId: string | null) => void;
}

export function HeroTriad({
  items,
  inset,
  contributorsByGoal,
  ownersByGoal,
  onOpenInitiative,
  onOpenQuestion,
  onDismissQuestion,
  onAskJamie,
  onCreateInitiative,
  onFocusChange,
}: HeroTriadProps) {
  const [focusedId, setFocusedId] = useState<string | null>(items[0]?.id ?? null);

  // Keep focusedId valid whenever the ranked top-3 list updates.
  const activeHero = items.find((i) => i.id === focusedId) ?? items[0] ?? null;

  useEffect(() => {
    const nextId = activeHero?.id ?? null;
    if (nextId !== focusedId) setFocusedId(nextId);
    onFocusChange?.(nextId);
  }, [activeHero?.id]);

  if (!items.length || !activeHero) {
    return (
      <div
        className="ht-stage"
        data-testid="ic-hero-triad"
        style={inset ? { paddingLeft: inset + 28 } : undefined}
      >
        <div className="ht-empty">
          <h2 className="ht-hero-title">No initiatives yet</h2>
          <p className="ht-hero-rationale">Start your first initiative to plan milestones, brainstorm decisions, and track work with Jamie.</p>
          <div className="ht-decision-actions">
            <button type="button" className="ht-btn-primary" onClick={(e) => onCreateInitiative({ x: e.clientX, y: e.clientY })}>
              + Initiative
            </button>
          </div>
        </div>
      </div>
    );
  }

  const minimized = items.filter((i) => i.id !== activeHero.id);
  const reasonLine = heroTriadReasonLine(items);

  return (
    <div
      className="ht-stage"
      data-testid="ic-hero-triad"
      style={inset ? { paddingLeft: inset + 28 } : undefined}
    >
      <div className="ht-inner">
        <article
          className={`ht-hero${activeHero.hasLiveJob ? " sb-working" : ""}`}
          data-testid="ic-hero-card"
          data-goal-id={activeHero.id}
          data-active-job={activeHero.hasLiveJob ? "true" : undefined}
        >
          {activeHero.hasLiveJob && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
          <div>
            <div className="ht-hero-top">
              <div className="ht-eyebrow ht-eyebrow-row">
                {activeHero.priority && (
                  <span className={`sc-prio-badge is-${activeHero.priority}`}>
                    {activeHero.priority.toUpperCase()}
                  </span>
                )}
                <span>
                  Priority #{activeHero.rank} ·{" "}
                  <span className={`ht-st-${activeHero.statusTone}`}>{activeHero.statusLabel}</span>
                </span>
                {ownersByGoal?.[activeHero.id]?.length ? (
                  <span className="sc-owner-pill" data-testid="ic-initiative-owner-pill">
                    Owner: {ownersByGoal[activeHero.id]!.map((o) => o.personName || o.actor).join(", ")}
                  </span>
                ) : null}
              </div>
              <div className="ht-hero-top-right">
                {contributorsByGoal?.[activeHero.id]?.length ? (
                  <ContributorStack
                    contributors={contributorsByGoal[activeHero.id]!}
                    placement="inline"
                    size="md"
                    cardId={activeHero.id}
                  />
                ) : null}
                <span className="ht-rank-tag ht-rank-primary">In Focus</span>
              </div>
            </div>
            <h2 className="ht-hero-title">{activeHero.title}</h2>
            <p className="ht-hero-rationale">{activeHero.contextText}</p>
          </div>

          <div className={`ht-decision${activeHero.calloutTone === "urgent" ? " is-urgent" : ""}`}>
            <div className="ht-eyebrow">
              <span className={activeHero.calloutTone === "urgent" ? "ht-amber" : undefined}>
                {activeHero.calloutLabel}
              </span>
            </div>
            <div className="ht-decision-q">{activeHero.calloutText}</div>
            <div className="ht-decision-actions">
              <button
                type="button"
                className="ht-btn-primary"
                data-testid="ic-hero-primary-action"
                onClick={() => {
                  if (activeHero.primaryActionKind === "question" && activeHero.topOpenQuestion) {
                    onOpenQuestion(activeHero.topOpenQuestion.id);
                  } else {
                    onOpenInitiative(activeHero.id);
                  }
                }}
              >
                {activeHero.primaryActionLabel}
              </button>
              <button
                type="button"
                className="ht-btn-secondary"
                data-testid="ic-hero-secondary-action"
                onClick={() => onAskJamie(activeHero.id, activeHero.jamiePrompt)}
              >
                {activeHero.secondaryActionLabel}
              </button>
              {activeHero.primaryActionKind === "question" && activeHero.topOpenQuestion && onDismissQuestion && (
                <button
                  type="button"
                  className="ht-btn-secondary ht-btn-dismiss"
                  data-testid="ic-hero-dismiss-question"
                  title="Dismiss decision — remove from the canvas (undoable)"
                  onClick={() => onDismissQuestion(activeHero.topOpenQuestion!.id)}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>

          <div className="ht-hero-footer">
            <button
              type="button"
              className="ht-open-link"
              data-testid="ic-hero-open-full"
              onClick={() => onOpenInitiative(activeHero.id)}
            >
              Open full initiative →
            </button>
          </div>
        </article>

        {minimized.length > 0 && (
          <div className={`ht-bottom${minimized.length === 1 ? " is-single" : ""}`} data-testid="ic-hero-minimized-row">
            {minimized.map((item) => (
              <article
                key={item.id}
                className={`ht-mini${item.hasLiveJob ? " sb-working" : ""}`}
                data-testid="ic-hero-mini-card"
                data-goal-id={item.id}
                data-active-job={item.hasLiveJob ? "true" : undefined}
                role="button"
                tabIndex={0}
                title="Click to focus in hero"
                onClick={() => setFocusedId(item.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setFocusedId(item.id);
                  }
                }}
              >
                {item.hasLiveJob && <span className="sb-active-bar" data-testid="ic-active-job-bar" aria-hidden="true" />}
                <div className="ht-mini-top">
                  <div className="ht-mini-head">
                    {item.priority && (
                      <span className={`sc-prio-badge is-${item.priority}`}>
                        {item.priority.toUpperCase()}
                      </span>
                    )}
                    <h3 className="ht-mini-title">{item.title}</h3>
                  </div>
                  {contributorsByGoal?.[item.id]?.length ? (
                    <ContributorStack
                      contributors={contributorsByGoal[item.id]!}
                      placement="inline"
                      size="sm"
                      cardId={item.id}
                    />
                  ) : null}
                </div>
                <button
                  type="button"
                  className="ht-mini-open"
                  data-testid="ic-hero-mini-open"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenInitiative(item.id);
                  }}
                >
                  Open →
                </button>
              </article>
            ))}
          </div>
        )}

        {reasonLine && (
          <div className="ht-hub">
            <p className="ht-reason" data-testid="ic-hero-reason">
              {reasonLine}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

// Stacked contributor avatars for Initiative and Milestone boxes on the Infinite Canvas.
// Shows up to 5 overlapping circular avatars (profile picture when available, colored initials
// fallback matching Transcript's Avatar), a +N overflow count indicator when > 5 people
// contributed, and an expandable popover listing every contributor ordered by prevalence.
import { useEffect, useRef, useState } from "react";
import type { Contributor } from "../lib/contributors";
import { colourOf, initials } from "../lib/transcript";

export interface ContributorStackProps {
  contributors: readonly Contributor[];
  /** Maximum avatars shown before displaying a +N overflow pill (default 5). */
  maxVisible?: number;
  /** Avatar diameter variant: "sm" (20px) or "md" (22px). */
  size?: "sm" | "md";
  /** "corner" = positioned at upper-right corner of a box; "inline" = inline in a header row. */
  placement?: "corner" | "inline";
  /** Notifies parent host when the popover opens/closes (e.g. to elevate z-index). */
  onOpenChange?: (open: boolean) => void;
  /** Optional card ref_id for data attributes. */
  cardId?: string;
}

function ContributorAvatar({
  contributor,
  className,
}: {
  contributor: Contributor;
  className: string;
}) {
  const [broken, setBroken] = useState(false);
  const showImg = Boolean(contributor.avatarUrl) && !broken;
  return (
    <span
      className={className}
      style={showImg ? undefined : { background: colourOf(contributor.key) }}
      title={`${contributor.name} (${contributor.count} ${contributor.count === 1 ? "contribution" : "contributions"})`}
    >
      {showImg ? (
        <img
          src={contributor.avatarUrl!}
          alt={contributor.name}
          onError={() => setBroken(true)}
        />
      ) : (
        initials(contributor.name)
      )}
    </span>
  );
}

export function ContributorStack({
  contributors,
  maxVisible = 5,
  size = "md",
  placement = "corner",
  onOpenChange,
  cardId,
}: ContributorStackProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenState(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenState(false);
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!contributors.length) return null;

  const visible = contributors.slice(0, maxVisible);
  const overflow = Math.max(0, contributors.length - visible.length);
  const summaryTitle =
    `Contributors (${contributors.length}): ` +
    contributors
      .slice(0, 8)
      .map((c) => `${c.name} (${c.count})`)
      .join(", ") +
    (contributors.length > 8 ? ` +${contributors.length - 8} more` : "") +
    " — click to view all";

  return (
    <div
      ref={rootRef}
      className={`cs-wrap cs-${placement} cs-${size}${open ? " is-open" : ""}`}
      data-testid="ic-contributor-stack"
      data-card-id={cardId}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="cs-trigger"
        data-testid="ic-contributor-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`View ${contributors.length} ${contributors.length === 1 ? "contributor" : "contributors"}`}
        title={summaryTitle}
        onClick={(e) => {
          e.stopPropagation();
          setOpenState(!open);
        }}
      >
        <span className="cs-avatars">
          {visible.map((c, idx) => (
            <span key={c.key} className="cs-slot" style={{ zIndex: visible.length - idx }}>
              <ContributorAvatar contributor={c} className="cs-av" />
            </span>
          ))}
          {overflow > 0 && (
            <span
              className="cs-av cs-more"
              data-testid="ic-contributor-overflow"
              style={{ zIndex: 0 }}
            >
              +{overflow}
            </span>
          )}
        </span>
      </button>

      {open && (
        <div
          className="cs-pop"
          role="dialog"
          aria-label="Contributors"
          data-testid="ic-contributor-popover"
          onWheel={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="cs-pop-head">
            <span className="cs-pop-title">
              Contributors <span className="cs-pop-count">{contributors.length}</span>
            </span>
            <button
              type="button"
              className="cs-pop-close"
              aria-label="Close contributors list"
              onClick={() => setOpenState(false)}
            >
              ×
            </button>
          </div>
          <ul className="cs-list">
            {contributors.map((c) => (
              <li key={c.key} className="cs-row" data-testid="ic-contributor-row">
                <ContributorAvatar contributor={c} className="cs-av cs-av-lg" />
                <span className="cs-row-name">{c.name}</span>
                <span
                  className="cs-row-count"
                  title={`${c.count} ${c.count === 1 ? "contribution" : "contributions"}`}
                >
                  {c.count}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

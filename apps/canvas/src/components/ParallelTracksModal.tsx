// Centered modal for viewing existing parallel tracks branching from an initiative or milestone
// and adding new parallel tracks (up to MAX_PARALLEL_TRACKS per source).
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, GitBranch, Plus, X } from "lucide-react";
import { MAX_PARALLEL_TRACKS, type Card, type ParallelTrackSummary } from "../lib/plan";

export interface ParallelTracksModalProps {
  parentCard: Card;
  tracks: ParallelTrackSummary[];
  onAddTrack: (trackName: string, milestoneName: string) => Promise<boolean>;
  onSelectTrack?: (milestoneId: string) => void;
  onClose: () => void;
}

export function ParallelTracksModal({
  parentCard,
  tracks,
  onAddTrack,
  onSelectTrack,
  onClose,
}: ParallelTracksModalProps) {
  const [trackName, setTrackName] = useState("");
  const [milestoneName, setMilestoneName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const trackInputRef = useRef<HTMLInputElement | null>(null);

  const sourceKind = parentCard.role === "goal" ? "initiative" : "milestone";
  const count = tracks.length;
  const atLimit = count >= MAX_PARALLEL_TRACKS;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const submit = async () => {
    if (submitting) return;
    if (atLimit) {
      setError(`Limit of ${MAX_PARALLEL_TRACKS} parallel tracks from one ${sourceKind} reached.`);
      return;
    }
    const cleanTrack = trackName.trim();
    const cleanMilestone = milestoneName.trim();
    if (!cleanTrack) {
      setError("Enter a track name.");
      trackInputRef.current?.focus();
      return;
    }
    if (!cleanMilestone) {
      setError("Enter the first milestone's name.");
      return;
    }
    if (tracks.some((t) => t.name.toLowerCase() === cleanTrack.toLowerCase())) {
      setError(`A track named "${cleanTrack}" already branches from this ${sourceKind}.`);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const ok = await onAddTrack(cleanTrack, cleanMilestone);
      if (ok) {
        setTrackName("");
        setMilestoneName("");
        trackInputRef.current?.focus();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const modal = (
    <div
      className="art-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Parallel tracks"
      data-testid="ic-create-track-dialog"
      onClick={onClose}
      onPointerDown={stop}
      onWheel={stop}
      onKeyDown={stop}
    >
      <div className="sb-tracks-modal" onClick={stop}>
        <header className="art-modal-head">
          <div className="art-modal-title-wrap">
            <span className="art-modal-icon">
              <GitBranch className="size-4" aria-hidden="true" />
            </span>
            <div className="art-modal-titles">
              <div className="sb-tracks-title-row">
                <h2 className="art-modal-title">Parallel tracks</h2>
                <span
                  className={`sb-tracks-count${atLimit ? " sb-tracks-count-limit" : ""}`}
                  data-testid="ic-tracks-count"
                >
                  {count} / {MAX_PARALLEL_TRACKS}
                </span>
              </div>
              <div className="art-modal-sub">
                <span>
                  Branching from <strong>{parentCard.title}</strong>
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="art-modal-btn"
            aria-label="Close"
            onClick={onClose}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="sb-tracks-body">
          <section className="sb-tracks-section" aria-label="Existing tracks">
            <div className="sb-tracks-sec-head">
              <span>Existing tracks</span>
              <span className="sb-tracks-sec-meta">
                {count === 0 ? "None yet" : count === 1 ? "1 track" : `${count} tracks`}
              </span>
            </div>
            {count === 0 ? (
              <p className="sb-tracks-empty" data-testid="ic-tracks-empty">
                No parallel tracks branch from this {sourceKind} yet. Add one below.
              </p>
            ) : (
              <ul className="sb-tracks-list" data-testid="ic-tracks-list">
                {tracks.map((t) => {
                  const first = t.milestones[0];
                  const msCount = t.milestones.length;
                  const preview = t.milestones.map((m) => m.title).join(" → ");
                  return (
                    <li key={t.name} className="sb-tracks-item" data-testid="ic-tracks-item">
                      <button
                        type="button"
                        className="sb-tracks-item-btn"
                        disabled={!first || !onSelectTrack}
                        onClick={() => {
                          if (first && onSelectTrack) {
                            onSelectTrack(first.id);
                            onClose();
                          }
                        }}
                        title={first ? `Focus "${t.name}" on the canvas` : t.name}
                      >
                        <div className="sb-tracks-item-top">
                          <span className="sb-tracks-item-name">
                            <i className="sb-tracks-dot" aria-hidden="true" />
                            {t.name}
                          </span>
                          <span className="sb-tracks-item-count">
                            {msCount === 1 ? "1 milestone" : `${msCount} milestones`}
                          </span>
                        </div>
                        <div className="sb-tracks-item-preview">{preview}</div>
                        {first && onSelectTrack && (
                          <ArrowUpRight className="sb-tracks-item-go size-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="sb-tracks-section sb-tracks-add-section" aria-label="Add new track">
            <div className="sb-tracks-sec-head">
              <span>Add new track</span>
            </div>
            {atLimit ? (
              <div className="sb-tracks-limit-banner" data-testid="ic-tracks-limit-banner">
                Limit reached: up to {MAX_PARALLEL_TRACKS} parallel tracks can branch from one {sourceKind}.
              </div>
            ) : (
              <div className="sb-tracks-form">
                <label className="sb-create-field">
                  <span>Track name</span>
                  <input
                    ref={trackInputRef}
                    type="text"
                    autoFocus
                    disabled={submitting}
                    placeholder="e.g. Concept retrieval"
                    data-testid="ic-create-track-name"
                    value={trackName}
                    onChange={(e) => {
                      setTrackName(e.target.value);
                      if (error) setError(null);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Escape") onClose();
                    }}
                  />
                </label>
                <label className="sb-create-field">
                  <span>First milestone</span>
                  <input
                    type="text"
                    disabled={submitting}
                    placeholder="e.g. Review Orchestrator"
                    data-testid="ic-create-track-milestone"
                    value={milestoneName}
                    onChange={(e) => {
                      setMilestoneName(e.target.value);
                      if (error) setError(null);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void submit();
                      } else if (e.key === "Escape") {
                        onClose();
                      }
                    }}
                  />
                </label>
                {error && (
                  <p className="sb-tracks-err" role="alert" data-testid="ic-create-track-error">
                    {error}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        <footer className="sb-tracks-foot">
          <button type="button" className="sb-btn sb-small" onClick={onClose}>
            Done
          </button>
          <button
            type="button"
            className="sb-btn sb-primary sb-small"
            data-testid="ic-create-track-submit"
            disabled={atLimit || submitting}
            onClick={() => void submit()}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {submitting ? "Adding…" : "Add track"}
          </button>
        </footer>
      </div>
    </div>
  );

  return modal;
}

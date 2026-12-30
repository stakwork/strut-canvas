// Right-hand inspector panel for a selected Claim: inline edit of claim text,
// reasoning chain navigation (premises & conclusions + one-click "Chain next claim"),
// linked canvas objects (any Initiative, Milestone, Feature, Brainstorm, Product,
// Subsystem, or Claim), searchable link picker, and soft-delete with Undo.
import { useContext, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { ArrowRight, Link2, Plus, Trash2, X } from "lucide-react";
import { displayActor } from "../lib/author";
import type { Brainstorms } from "../lib/brainstorm";
import {
  allLinkableObjects,
  editClaimTextRequest,
  linkClaimRequest,
  resolveTargetLabel,
  unlinkClaimRequest,
  wouldClaimChainCycle,
  type CanvasObjectOption,
  type ClaimItem,
  type ClaimsData,
} from "../lib/claims";
import type { Plan } from "../lib/plan";
import type { SchematicData } from "../lib/schematic";
import { AuthorDirectory } from "./Byline";
import { Editable, type Act } from "./Details";

export function ClaimDetailsPanel({
  claim,
  claims,
  plan,
  brainstorms,
  schematic,
  act,
  initialLinkPickerOpen = false,
  zIndex,
  onFocusOverlay,
  onClose,
  onSelectClaim,
  onChainNext,
  onNavigateTarget,
  onDelete,
}: {
  claim: ClaimItem;
  claims: ClaimsData;
  plan?: Plan | null;
  brainstorms?: Brainstorms | null;
  schematic?: SchematicData | null;
  act: Act;
  initialLinkPickerOpen?: boolean;
  zIndex?: number;
  onFocusOverlay?: () => void;
  onClose: () => void;
  onSelectClaim: (claimId: string) => void;
  onChainNext: (claim: ClaimItem) => void;
  onNavigateTarget: (targetId: string, targetType: string) => void;
  onDelete: (claim: ClaimItem) => void;
}) {
  const dir = useContext(AuthorDirectory);
  const [pickerOpen, setPickerOpen] = useState(initialLinkPickerOpen);
  const [pickerMode, setPickerMode] = useState<"any" | "premise" | "conclusion">("any");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setPickerOpen(initialLinkPickerOpen);
    setPickerMode("any");
    setSearch("");
  }, [claim.id, initialLinkPickerOpen]);

  const linkedSet = useMemo(() => {
    const s = new Set<string>();
    for (const l of claim.links) s.add(l.targetId);
    for (const id of claim.leadsTo) s.add(id);
    for (const id of claim.fromClaims) s.add(id);
    return s;
  }, [claim]);

  const candidates = useMemo(() => {
    const all = allLinkableObjects({ plan, brainstorms, schematic, claims, excludeId: claim.id });
    const filtered = pickerMode === "any" ? all : all.filter((o) => o.kind === "Claim");
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matched = words.length
      ? filtered.filter((o) => {
          const hay = `${o.kind} ${o.title} ${o.meta}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
      : filtered;
    return matched.slice(0, 40).map((o) => {
      const already =
        pickerMode === "premise"
          ? claim.fromClaims.includes(o.id)
          : pickerMode === "conclusion"
            ? claim.leadsTo.includes(o.id)
            : linkedSet.has(o.id);
      const cycle =
        o.kind === "Claim" &&
        (pickerMode === "premise"
          ? wouldClaimChainCycle(claims, o.id, claim.id)
          : wouldClaimChainCycle(claims, claim.id, o.id));
      return { option: o, already, cycle };
    });
  }, [plan, brainstorms, schematic, claims, claim, pickerMode, search, linkedSet]);

  const doLink = async (opt: CanvasObjectOption) => {
    setBusyId(opt.id);
    try {
      const reverse = opt.kind === "Claim" && pickerMode === "premise";
      const label =
        opt.kind === "Claim"
          ? reverse
            ? `Linking premise "${opt.title.slice(0, 40)}"`
            : `Chaining to "${opt.title.slice(0, 40)}"`
          : `Linking to ${opt.kind} "${opt.title.slice(0, 40)}"`;
      const ok = await act(linkClaimRequest(claim.id, opt.id, reverse ? { reverse: true } : undefined), label);
      if (ok) {
        setPickerOpen(false);
        setSearch("");
      }
    } finally {
      setBusyId(null);
    }
  };

  const doUnlink = async (targetId: string, label: string, reverse = false) => {
    setBusyId(targetId);
    try {
      await act(unlinkClaimRequest(claim.id, targetId, reverse ? { reverse: true } : undefined), `Unlinking ${label}`);
    } finally {
      setBusyId(null);
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      setPickerOpen(false);
    }
  };

  const speakerLabel = claim.speaker ? displayActor(claim.speaker, dir) : null;
  const createdDate = claim.createdAt ? new Date(claim.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null;

  return (
    <aside
      className="sb-detail cl-detail"
      data-testid="ic-claim-detail"
      style={zIndex !== undefined ? { zIndex } : undefined}
      onPointerDownCapture={onFocusOverlay}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="cl-detail-head">
        <span className="cl-badge">CLAIM</span>
        <div className="cl-detail-head-actions">
          <button
            type="button"
            className="sb-btn sb-small"
            data-testid="ic-claim-delete"
            title="Remove claim (undoable)"
            onClick={() => onDelete(claim)}
          >
            <Trash2 size={12} />
            Delete
          </button>
          <button type="button" className="sb-unlink" aria-label="Close claim panel" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="cl-detail-body">
        <Editable
          long
          className="sb-edit-title cl-edit-title"
          label="Claim text"
          value={claim.text}
          placeholder="State a claim…"
          onSave={(next) => next && void act(editClaimTextRequest(claim.id, next), "Updating claim")}
        />

        <div className="cl-quick-row">
          <button
            type="button"
            className="sb-btn sb-small sb-primary"
            data-testid="ic-claim-chain-next"
            onClick={() => onChainNext(claim)}
          >
            <Plus size={12} />
            Chain next claim
          </button>
          <button
            type="button"
            className="sb-btn sb-small"
            data-testid="ic-claim-open-link-picker"
            onClick={() => {
              setPickerMode("any");
              setPickerOpen((o) => !o);
            }}
          >
            <Link2 size={12} />
            Link object
          </button>
        </div>

        {/* Reasoning Chain: Premises & Conclusions */}
        <div className="cl-section">
          <div className="cl-sec-head">
            <span className="sb-meta">Chain of reasoning</span>
            <button
              type="button"
              className="cl-mini-add"
              data-testid="ic-claim-add-premise"
              onClick={() => {
                setPickerMode("premise");
                setPickerOpen(true);
              }}
            >
              + Premise
            </button>
          </div>

          {claim.fromClaims.length > 0 && (
            <div className="cl-subsec">
              <small className="cl-sublabel">Follows from ({claim.fromClaims.length})</small>
              <ul className="sb-kids sb-work-list" data-testid="ic-claim-premises">
                {claim.fromClaims.map((pid) => {
                  const pClaim = claims.byId[pid];
                  if (!pClaim) return null;
                  return (
                    <li key={pid}>
                      <span className="cl-chain-dot" aria-hidden="true" />
                      <span className="sb-work-item">
                        <button type="button" className="sb-link" onClick={() => onSelectClaim(pid)}>
                          {pClaim.text}
                        </button>
                        <button
                          type="button"
                          className="sb-unlink"
                          aria-label={`Unlink premise ${pClaim.name}`}
                          disabled={busyId === pid}
                          onClick={() => void doUnlink(pid, "premise", true)}
                        >
                          ×
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {claim.leadsTo.length > 0 && (
            <div className="cl-subsec">
              <small className="cl-sublabel">Leads to ({claim.leadsTo.length})</small>
              <ul className="sb-kids sb-work-list" data-testid="ic-claim-conclusions">
                {claim.leadsTo.map((cid) => {
                  const cClaim = claims.byId[cid];
                  if (!cClaim) return null;
                  return (
                    <li key={cid}>
                      <ArrowRight size={11} className="cl-chain-ico" aria-hidden="true" />
                      <span className="sb-work-item">
                        <button type="button" className="sb-link" onClick={() => onSelectClaim(cid)}>
                          {cClaim.text}
                        </button>
                        <button
                          type="button"
                          className="sb-unlink"
                          aria-label={`Unlink conclusion ${cClaim.name}`}
                          disabled={busyId === cid}
                          onClick={() => void doUnlink(cid, "conclusion")}
                        >
                          ×
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {claim.fromClaims.length === 0 && claim.leadsTo.length === 0 && (
            <p className="cl-empty-note">Not chained yet. Click “Chain next claim” or drag from the claim’s handle onto another claim.</p>
          )}
        </div>

        {/* Linked Canvas Objects */}
        <div className="cl-section">
          <div className="cl-sec-head">
            <span className="sb-meta">Linked objects · {claim.links.length}</span>
          </div>
          {claim.links.length > 0 ? (
            <ul className="sb-kids sb-work-list" data-testid="ic-claim-links">
              {claim.links.map((l) => {
                const info = resolveTargetLabel(l.targetId, l.targetType, l.targetName, { plan, brainstorms, schematic, claims });
                return (
                  <li key={l.targetId} data-testid="ic-claim-link-item">
                    <span className="cl-type-tag">{info.type}</span>
                    <span className="sb-work-item">
                      <button
                        type="button"
                        className="sb-link"
                        onClick={() => onNavigateTarget(l.targetId, info.type)}
                      >
                        {info.title}
                      </button>
                      <button
                        type="button"
                        className="sb-unlink"
                        data-testid="ic-claim-unlink-obj"
                        aria-label={`Unlink ${info.title}`}
                        disabled={busyId === l.targetId}
                        onClick={() => void doUnlink(l.targetId, info.title)}
                      >
                        ×
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="cl-empty-note">Not linked to any object yet. Drag a handle onto any card or pick one below.</p>
          )}

          {pickerOpen && (
            <div className="sb-link-picker cl-link-picker" data-testid="ic-claim-link-picker">
              <div className="sb-link-picker-head">
                <input
                  type="search"
                  autoFocus
                  aria-label="Search objects or claims to link"
                  data-testid="ic-claim-link-search"
                  placeholder={
                    pickerMode === "premise"
                      ? "Search claims to add as premise…"
                      : "Search initiatives, milestones, features, products, claims…"
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={onSearchKey}
                />
                <button type="button" className="sb-unlink" aria-label="Close link picker" onClick={() => setPickerOpen(false)}>
                  ×
                </button>
              </div>
              <div className="sb-link-results">
                {candidates.length === 0 ? (
                  <small className="sb-quiet">No matching objects found.</small>
                ) : (
                  candidates.map(({ option, already, cycle }) => (
                    <button
                      key={option.id}
                      type="button"
                      className="sb-link-option"
                      data-testid="ic-claim-link-option"
                      disabled={already || cycle || busyId === option.id}
                      title={
                        already
                          ? "Already linked"
                          : cycle
                            ? "Cannot chain: would create a circular loop"
                            : option.meta || undefined
                      }
                      onClick={() => void doLink(option)}
                    >
                      <span className="cl-type-tag">{option.kind}</span>
                      <span className="sb-link-option-title">{option.title}</span>
                      <small className="sb-quiet">
                        {already ? "Linked" : cycle ? "Cycle" : option.meta}
                      </small>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {(speakerLabel || createdDate) && (
        <div className="cl-detail-foot">
          {speakerLabel && <span>{speakerLabel}</span>}
          {speakerLabel && createdDate && <span>·</span>}
          {createdDate && <span>{createdDate}</span>}
        </div>
      )}
    </aside>
  );
}

// Spacious modal for viewing, editing, and approving/rejecting Concept (and
// other editable) proposal cards from the Infinite Canvas Jamie chat panel.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Lightbulb,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useHost, useStrutClient } from "@strut/kit";
import { ConceptNodeIcon } from "strut/views";
import { ConceptTreePreview } from "strut/jamie/components/ConceptTreePreview";
import { DiffPreview } from "strut/jamie/components/DiffPreview";
import { Markdown } from "strut/jamie/components/Markdown";
import { Notice, Pill, errorText } from "strut/jamie/components/bits";
import {
  ADMIN_MUST_APPROVE,
  acceptLook,
  conceptProposalTarget,
  stepLabel,
  waitingFor,
} from "strut/jamie/lib/proposals";
import type { Tone } from "strut/jamie/lib/jobs";
import type { CardField, EditableField, Proposal, ProposalBrief, ProposalStatus } from "strut/jamie/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

/** True when `proposal/decide` was refused by Strut's first-party app gate. */
function isFirstPartyDecideError(message: string | undefined | null): boolean {
  if (!message) return false;
  return /strut's own app|person's decision/i.test(message);
}

const STATUS_META: Record<ProposalStatus, { label: string; tone: Tone }> = {
  pending: { label: "Waiting on you", tone: "attention" },
  accepted: { label: "Applying", tone: "running" },
  applied: { label: "Applied", tone: "ok" },
  rejected: { label: "Rejected", tone: "muted" },
  failed: { label: "Failed", tone: "failed" },
};

const WAITING_ON_ADMIN: { label: string; tone: Tone } = { label: "Waiting on an admin", tone: "attention" };
const WAITING: { label: string; tone: Tone } = { label: "Waiting", tone: "attention" };

function fullTextsFor(step: string, input: unknown, editable?: EditableField[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  if (step === "knowledge/write-pages" && input && typeof input === "object" && !Array.isArray(input)) {
    const pages = (input as Record<string, unknown>)["pages"];
    if (Array.isArray(pages)) {
      for (const p of pages) {
        if (
          p &&
          typeof p === "object" &&
          typeof (p as Record<string, unknown>)["name"] === "string" &&
          typeof (p as Record<string, unknown>)["text"] === "string"
        ) {
          out[(p as Record<string, unknown>)["name"] as string] = (p as Record<string, unknown>)["text"] as string;
        }
      }
    }
  }
  const docs = editable?.find((f) => f.key === "docs")?.value;
  if (docs) out["Change text"] = docs;
  return Object.keys(out).length ? out : undefined;
}

export function ConceptProposalModal({
  brief,
  onClose,
  onDecided,
}: {
  brief: ProposalBrief;
  onClose: () => void;
  onDecided?: (action: "accept" | "reject", out: Proposal) => void;
}) {
  const host = useHost();
  const client = useStrutClient();
  const qc = useQueryClient();
  const key = ["assistant", "proposal", brief.id] as const;

  const live = useQuery({
    queryKey: key,
    queryFn: () => client.run<Proposal>("proposal/get", { id: brief.id }),
    staleTime: 10_000,
    refetchInterval: (q) => (q.state.data?.status === "accepted" ? 2_000 : false),
  });

  const p = live.data;
  const status: ProposalStatus = p?.status ?? brief.status;
  const card = p?.card ?? brief.card;
  const step = p?.step ?? brief.step;
  const title = card?.title ?? p?.title ?? brief.title;
  const summary = card?.summary ?? brief.summary;
  const rationale = p?.rationale ?? brief.rationale;
  const editable = card?.editable;
  const dangers = card?.fields.filter((f) => f.danger) ?? [];
  const diffs = card?.fields.filter((f) => !f.danger && f.kind === "diff") ?? [];
  const others = p?.viewer?.decides === false;
  const canDecide = !others && (status === "pending" || status === "failed");
  const accept = acceptLook(p?.approver ?? brief.approver, p?.viewer);
  const canEdit = canDecide && accept === "accept" && !!editable?.length;
  const conceptTarget = useMemo(
    () => conceptProposalTarget(step, p?.input, { resultOutput: p?.result?.output, edits: p?.decision?.edits }),
    [step, p?.input, p?.result?.output, p?.decision?.edits],
  );

  const [fullScreen, setFullScreen] = useState(false);
  const [deciding, setDeciding] = useState<"accept" | "reject" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [gateBlocked, setGateBlocked] = useState(false);
  const [copiedEdits, setCopiedEdits] = useState(false);
  const [previewDocs, setPreviewDocs] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() =>
    editable?.length ? Object.fromEntries(editable.map((f) => [f.key, f.value])) : {},
  );

  // Sync editable field defaults once live `proposal/get` loads (without clobbering user edits).
  const editableSig = editable?.map((f) => `${f.key}:${f.value.length}`).join("|") ?? "";
  useEffect(() => {
    if (!editable?.length) return;
    setValues((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return Object.fromEntries(editable.map((f) => [f.key, f.value]));
    });
  }, [editableSig]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const hasEdits = useMemo(() => {
    if (!editable?.length) return false;
    return editable.some((f) => (values[f.key] ?? f.value) !== f.value);
  }, [editable, values]);

  const extraFields: CardField[] = useMemo(() => {
    const editableLabels = new Set((editable ?? []).map((f) => f.label));
    return (card?.fields ?? []).filter(
      (f) => !f.danger && f.kind !== "diff" && !(canEdit && editableLabels.has(f.label)),
    );
  }, [card?.fields, editable, canEdit]);

  const edited = status === "applied" && !!(p?.decision?.edits || p?.decision?.input);
  const look =
    status === "pending" && others && accept !== "admin"
      ? WAITING
      : status === "pending" && accept === "admin"
        ? WAITING_ON_ADMIN
        : (STATUS_META[status] ?? STATUS_META.pending);

  const proposalHref = brief.url || `/proposals/${encodeURIComponent(brief.id)}`;
  const jamieHref = `?app=strut/jamie`;

  const decide = async (action: "accept" | "reject") => {
    if (action === "accept" && canEdit && editable?.length) {
      const missing = editable.find((f) => f.required && !(values[f.key] ?? "").trim());
      if (missing) {
        setNote(`${missing.label} cannot be empty.`);
        return;
      }
    }
    setDeciding(action);
    setNote(null);
    setGateBlocked(false);
    try {
      const edits = action === "accept" && canEdit && hasEdits ? values : undefined;
      const out = await client.run<Proposal>("proposal/decide", {
        id: brief.id,
        action,
        ...(edits ? { edits } : {}),
      });
      qc.setQueryData(key, out);
      void qc.invalidateQueries({ queryKey: ["assistant", "proposals"] });
      void qc.invalidateQueries({ queryKey: ["assistant", "list"] });
      void qc.invalidateQueries({ queryKey: ["ic", "thread-proposals"] });
      void qc.invalidateQueries({ queryKey: ["ic", "proposals"] });
      if (out.status === "applied") {
        if (step.startsWith("knowledge/") || step === "graph/create-triplet") {
          void qc.invalidateQueries({ queryKey: ["strut", "concept-tree"] });
        }
      } else if (action === "accept" && out.status === "failed") {
        setNote(out.result?.error ?? "Failed to apply proposal.");
        return;
      }
      onDecided?.(action, out);
    } catch (err) {
      const msg = errorText(err);
      if (isFirstPartyDecideError(msg)) {
        setGateBlocked(true);
      } else {
        setNote(msg);
      }
      void qc.invalidateQueries({ queryKey: key });
    } finally {
      setDeciding(null);
    }
  };

  const copyEditedText = async () => {
    const docs = values["docs"];
    const name = values["name"];
    const desc = values["description"];
    const parts = [name ? `# ${name}` : "", desc ? desc : "", docs ? docs : ""].filter(Boolean);
    const payload = parts.join("\n\n") || JSON.stringify(values, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedEdits(true);
      window.setTimeout(() => setCopiedEdits(false), 2_000);
    } catch {
      // Clipboard may be unavailable in restricted frames.
    }
  };

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const reason = p?.decision?.reason && status === "rejected" ? p.decision.reason : undefined;
  const outcome = status === "applied" ? p?.result?.outcome : undefined;
  const adminOnly = canDecide && accept === "admin";

  const modal = (
    <div
      className="art-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="ic-concept-proposal-modal"
      onClick={onClose}
      onPointerDown={stop}
      onWheel={stop}
      onKeyDown={stop}
    >
      <div
        className={`art-modal ic-proposal-modal${fullScreen ? " art-modal-full" : ""}`}
        onClick={stop}
      >
        <header className="art-modal-head">
          <div className="art-modal-title-wrap">
            <span className="art-modal-icon">
              {step.startsWith("knowledge/") ? (
                <ConceptNodeIcon aria-hidden className="size-4 text-amber-600" />
              ) : (
                <Lightbulb className="size-4 text-amber-600" />
              )}
            </span>
            <div className="art-modal-titles">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="art-modal-title">{title}</h2>
                {edited && <Pill tone="running">Edited</Pill>}
                <Pill tone={look.tone} spin={status === "accepted"}>
                  {look.label}
                </Pill>
              </div>
              <div className="art-modal-sub">
                <span className="art-modal-kind">{stepLabel(step)}</span>
              </div>
            </div>
          </div>
          <div className="art-modal-actions">
            <button
              type="button"
              className="art-modal-btn"
              onClick={() => setFullScreen((v) => !v)}
              title={fullScreen ? "Restore size" : "Full screen"}
            >
              {fullScreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>
            <button
              type="button"
              className="art-modal-close"
              onClick={onClose}
              aria-label="Close"
              data-testid="ic-proposal-modal-close"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        <div className="ic-proposal-modal-body">
          {summary && (
            <p className="whitespace-pre-wrap break-words text-sm text-[#4a4134]">{summary}</p>
          )}

          {rationale && (
            <div className="rounded-lg border border-[#e3d9c5] bg-[#faf6ee] px-3 py-2 text-xs text-[#5d5242]">
              <span className="font-semibold text-[#3f3629]">Why: </span>
              {rationale}
            </div>
          )}

          {conceptTarget && <ConceptTreePreview target={conceptTarget} status={status} />}

          {dangers.length > 0 && (
            <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1.5 rounded-lg border border-[#e6c89a] bg-[#f4e5cd] px-3 py-2 text-xs text-[#78350f]">
              {dangers.map((f, i) => (
                <div key={i} className="contents">
                  <dt className="font-semibold">{f.label}</dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-words">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {diffs.length > 0 && (
            <DiffPreview fields={diffs} fullTexts={fullTextsFor(step, p?.input, editable)} />
          )}

          {canEdit && editable && editable.length > 0 && (
            <div className="space-y-3 rounded-lg border border-[#e3d9c5] bg-[#fffdf8] p-3.5" data-testid="ic-proposal-modal-editor">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3f3629]">
                  <Pencil className="size-3.5 text-amber-600" />
                  Concept fields
                </span>
                {editable.some((f) => f.kind === "multiline") && (
                  <div className="inline-flex items-center rounded-md border border-[#ddd3be] bg-[#f5efe2] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewDocs(false)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${!previewDocs ? "bg-white text-[#2f271d] shadow-xs" : "text-[#6e6352] hover:text-[#2f271d]"}`}
                    >
                      <Pencil className="size-3" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewDocs(true)}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors ${previewDocs ? "bg-white text-[#2f271d] shadow-xs" : "text-[#6e6352] hover:text-[#2f271d]"}`}
                    >
                      <Eye className="size-3" />
                      Preview
                    </button>
                  </div>
                )}
              </div>

              {editable.map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="text-xs font-medium text-[#5d5242]">{f.label}</span>
                  {f.kind === "multiline" ? (
                    previewDocs ? (
                      <div className="min-h-48 rounded-md border border-[#e3d9c5] bg-white p-3 text-sm leading-relaxed">
                        <Markdown text={values[f.key] ?? ""} className="text-sm" />
                      </div>
                    ) : (
                      <Textarea
                        value={values[f.key] ?? ""}
                        onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                        disabled={deciding !== null}
                        rows={12}
                        className="min-h-56 bg-white font-mono text-xs leading-relaxed text-[#241e16]"
                        data-testid={`ic-proposal-modal-field-${f.key}`}
                      />
                    )
                  ) : (
                    <Input
                      value={values[f.key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                      disabled={deciding !== null}
                      className="h-9 bg-white text-sm text-[#241e16]"
                      data-testid={`ic-proposal-modal-field-${f.key}`}
                    />
                  )}
                </label>
              ))}
            </div>
          )}

          {extraFields.length > 0 && (
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 rounded-lg border border-[#e3d9c5] bg-[#faf6ee] p-3 text-xs">
              {extraFields.map((f, i) => (
                <div key={i} className="contents">
                  <dt className="font-medium text-[#6e6352]">{f.label}</dt>
                  <dd className="min-w-0 whitespace-pre-wrap break-words text-[#2f271d]">
                    {f.kind === "markdown" ? <Markdown text={f.value} className="text-xs" /> : f.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          {reason && <p className="text-xs text-[#6e6352]">Reason: {reason}</p>}
          {p?.result?.error && <Notice tone="warn">{p.result.error}</Notice>}
          {outcome && (
            <div className="rounded-lg border border-[#cfe3d4] bg-[#f1f8f3] p-3 text-xs">
              <Markdown text={outcome} className="text-xs" />
            </div>
          )}

          {gateBlocked && (
            <div
              className="space-y-2 rounded-lg border border-[#e6c89a] bg-[#f4e5cd] px-3.5 py-2.5 text-xs text-[#78350f]"
              data-testid="ic-proposal-gate-notice"
            >
              <p className="font-medium">
                Direct approval is currently restricted to Strut&apos;s Jamie app.
              </p>
              <p className="opacity-90">
                Open this proposal in Strut or Jamie to approve or reject it.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void host.openLink(proposalHref)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#d6b27c] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#5c2b0a] hover:bg-white"
                >
                  <ExternalLink className="size-3" />
                  Open in Strut
                </button>
                <button
                  type="button"
                  onClick={() => void host.openLink(jamieHref)}
                  className="inline-flex items-center gap-1 rounded-md border border-[#d6b27c] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#5c2b0a] hover:bg-white"
                >
                  <ExternalLink className="size-3" />
                  Open in Jamie
                </button>
                {hasEdits && (
                  <button
                    type="button"
                    onClick={() => void copyEditedText()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#d6b27c] bg-[#fffaf0] px-2.5 py-1 text-xs font-medium text-[#5c2b0a] hover:bg-white"
                  >
                    <Copy className="size-3" />
                    {copiedEdits ? "Copied edits" : "Copy edits"}
                  </button>
                )}
              </div>
            </div>
          )}

          {note && <Notice tone="warn">{note}</Notice>}

          {others && status === "pending" && (
            <p className="flex items-center gap-1.5 text-xs text-[#6e6352]">
              <ShieldCheck className="size-3.5" />
              {accept === "admin" ? ADMIN_MUST_APPROVE : waitingFor(p?.by?.actor)}
            </p>
          )}
        </div>

        <footer className="ic-proposal-modal-foot">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#6e6352]">
            <button
              type="button"
              onClick={() => void host.openLink(proposalHref)}
              className="inline-flex items-center gap-1 hover:text-[#241e16] hover:underline"
            >
              <ExternalLink className="size-3" />
              Open in Strut
            </button>
            <button
              type="button"
              onClick={() => void host.openLink(jamieHref)}
              className="inline-flex items-center gap-1 hover:text-[#241e16] hover:underline"
            >
              <ExternalLink className="size-3" />
              Open in Jamie
            </button>
          </div>
          <div className="flex items-center gap-2">
            {adminOnly && (
              <span className="inline-flex items-center gap-1 text-xs text-[#6e6352]">
                <ShieldCheck className="size-3.5" />
                {ADMIN_MUST_APPROVE}
              </span>
            )}
            {canDecide && status === "pending" && (
              <Button
                size="sm"
                variant="ghost"
                className="text-[#5d5242] hover:bg-[#e7decb] hover:text-[#241e16]"
                disabled={deciding !== null}
                onClick={() => void decide("reject")}
                data-testid="ic-proposal-modal-reject"
              >
                {deciding === "reject" ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />}
                {card?.actions.reject ?? "Reject"}
              </Button>
            )}
            {canDecide && accept === "accept" && (
              <Button
                size="sm"
                disabled={deciding !== null}
                onClick={() => void decide("accept")}
                data-testid="ic-proposal-modal-accept"
              >
                {deciding === "accept" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : status === "failed" ? (
                  <RotateCcw className="size-3.5" />
                ) : (
                  <Check className="size-3.5" />
                )}
                {status === "failed"
                  ? "Accept again"
                  : hasEdits
                    ? "Save & approve"
                    : (card?.actions.accept ?? "Approve")}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

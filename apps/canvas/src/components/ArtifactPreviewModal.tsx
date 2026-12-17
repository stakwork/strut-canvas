// Clean in-place preview modal over Infinite Canvas for job deliverables:
// HTML prototypes in a sandboxed iframe, PDFs rendered page-by-page inline,
// images, walkthroughs, markdown/text/diffs, tables, published apps, PRs, and links.
import { useEffect, useMemo, useState } from "react";
import {
  AppWindow,
  Briefcase,
  ExternalLink,
  FileCode,
  FileText,
  Film,
  GitPullRequest,
  Globe,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Music,
  Table2,
  Video,
  X,
} from "lucide-react";
import { runFileBlob, useHost, useRunFile, type RunFile } from "@strut/kit";
import { openPdf } from "@strut/kit/pdf";
import { ArtifactView, DocumentView, SheetView, WalkthroughPlayer } from "strut/views";
import { useJobRun } from "strut/jamie/components/ArtifactCard";
import {
  artifactKindLabel,
  fileRefOf,
  normalizeArtifactKind,
  type ArtifactKind,
  type CardArtifact,
} from "../lib/artifacts";

/** Consistent Lucide icon for an artifact's normalized kind. */
export function ArtifactIcon({
  artifact,
  className = "art-ico",
}: {
  artifact: Pick<CardArtifact, "kind" | "path" | "url" | "app">;
  className?: string;
}) {
  const kind: ArtifactKind = normalizeArtifactKind(artifact);
  switch (kind) {
    case "html":
      return <Globe className={className} aria-hidden="true" />;
    case "pdf":
      return <FileText className={className} aria-hidden="true" />;
    case "image":
      return <ImageIcon className={className} aria-hidden="true" />;
    case "app":
      return <AppWindow className={className} aria-hidden="true" />;
    case "walkthrough":
      return <Film className={className} aria-hidden="true" />;
    case "pull_request":
      return <GitPullRequest className={className} aria-hidden="true" />;
    case "diff":
    case "code":
      return <FileCode className={className} aria-hidden="true" />;
    case "table":
      return <Table2 className={className} aria-hidden="true" />;
    case "video":
      return <Video className={className} aria-hidden="true" />;
    case "audio":
      return <Music className={className} aria-hidden="true" />;
    case "markdown":
    case "text":
      return <FileText className={className} aria-hidden="true" />;
    default:
      return <ExternalLink className={className} aria-hidden="true" />;
  }
}

/** Inline scrollable PDF renderer using `@strut/kit/pdf` (works inside sandboxed frames where PDF iframes are blocked). */
function InlinePdfPreview({ file, title, onOpenExternal }: { file: RunFile; title: string; onOpenExternal?: () => void }) {
  const [pages, setPages] = useState<string[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    setPages([]);
    setTotal(0);
    setLoading(true);
    setErr(null);

    void (async () => {
      try {
        const blob = runFileBlob(file);
        const pdfFile = new File([blob], `${title || "document"}.pdf`, { type: "application/pdf" });
        const pdf = await openPdf(pdfFile);
        if (cancelled) {
          await pdf.close?.();
          return;
        }
        const count = Math.min(pdf.count, 20);
        setTotal(pdf.count);
        for (let n = 1; n <= count; n++) {
          const imgFile = await pdf.page(n, { maxSide: 1800 });
          if (cancelled) break;
          const u = URL.createObjectURL(imgFile);
          urls.push(u);
          setPages((prev) => [...prev, u]);
          if (n === 1) setLoading(false);
        }
        await pdf.close?.();
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : "Could not render PDF preview.");
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [file, title]);

  if (err) {
    return (
      <div className="art-modal-fallback">
        <p>{err}</p>
        {onOpenExternal && (
          <button type="button" className="sb-btn sb-primary" onClick={onOpenExternal}>
            Open PDF
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="art-pdf-stack" data-testid="art-preview-pdf">
      {loading && pages.length === 0 && <div className="art-modal-loading">Rendering PDF pages…</div>}
      {pages.map((src, idx) => (
        <figure key={src} className="art-pdf-page">
          <img src={src} alt={`${title} — page ${idx + 1}`} />
          {total > 1 && (
            <figcaption>
              Page {idx + 1} of {total}
            </figcaption>
          )}
        </figure>
      ))}
      {total > pages.length && !loading && (
        <p className="art-modal-note">
          Showing first {pages.length} of {total} pages.
        </p>
      )}
    </div>
  );
}

/** File-backed deliverable preview: resolves the owning run and renders HTML, PDF, image, walkthrough, table, or doc inline. */
function FileDeliverableBody({
  artifact,
  kind,
  rel,
  fileJob,
  onOpenExternal,
}: {
  artifact: CardArtifact;
  kind: ArtifactKind;
  rel: string;
  fileJob: string;
  onOpenExternal?: () => void;
}) {
  const needsLookup = fileJob !== artifact.job || !artifact.runId;
  const lookedUp = useJobRun(needsLookup ? fileJob : undefined, artifact.url ?? undefined);
  const workflow = needsLookup ? lookedUp.data?.workflow ?? "job" : artifact.workflow || "job";
  const runId = needsLookup ? lookedUp.data?.runId ?? "" : artifact.runId || "";

  const needsRawFile = kind === "html" || kind === "pdf" || kind === "markdown" || kind === "text" || kind === "diff" || kind === "code";
  const fileQuery = useRunFile(workflow, runId, rel, { enabled: needsRawFile && !!runId });

  if (needsLookup && lookedUp.isLoading) {
    return <div className="art-modal-loading">Loading preview…</div>;
  }
  if (!runId) {
    return (
      <div className="art-modal-fallback">
        <p>This file could not be loaded directly in place.</p>
        {onOpenExternal && (
          <button type="button" className="sb-btn sb-primary" onClick={onOpenExternal}>
            Open file
          </button>
        )}
      </div>
    );
  }

  if (kind === "image" || kind === "video" || kind === "audio") {
    return (
      <div className="art-modal-media" data-testid={`art-preview-${kind}`}>
        <ArtifactView workflow={workflow} runId={runId} path={rel} title={artifact.title} />
      </div>
    );
  }

  if (kind === "walkthrough") {
    const manifest = rel.endsWith("walkthrough.json") ? rel : `${rel.replace(/\/+$/, "")}/walkthrough.json`;
    return (
      <div className="art-modal-pad" data-testid="art-preview-walkthrough">
        <WalkthroughPlayer workflow={workflow} runId={runId} path={manifest} mode="full" />
      </div>
    );
  }

  if (kind === "table") {
    return (
      <div className="art-modal-pad" data-testid="art-preview-table">
        <SheetView workflow={workflow} runId={runId} path={rel} />
      </div>
    );
  }

  if (fileQuery.isLoading) {
    return <div className="art-modal-loading">Loading {artifactKindLabel(artifact).toLowerCase()}…</div>;
  }
  if (fileQuery.isError || !fileQuery.data) {
    return (
      <div className="art-modal-fallback">
        <p>Could not load {rel}.</p>
        {onOpenExternal && (
          <button type="button" className="sb-btn sb-primary" onClick={onOpenExternal}>
            Open in Strut
          </button>
        )}
      </div>
    );
  }

  if (kind === "html") {
    const html = fileQuery.data.text ?? "";
    return (
      <iframe
        sandbox="allow-scripts"
        srcDoc={html}
        title={artifact.title}
        className="art-modal-iframe"
        data-testid="art-preview-html"
      />
    );
  }

  if (kind === "pdf") {
    return <InlinePdfPreview file={fileQuery.data} title={artifact.title} onOpenExternal={onOpenExternal} />;
  }

  const docKind = kind === "markdown" ? "markdown" : "text";
  return (
    <div className="art-modal-pad art-modal-doc" data-testid={`art-preview-${kind}`}>
      <DocumentView file={fileQuery.data} kind={docKind} />
    </div>
  );
}

/** Build the Strut host link for opening an artifact outside the modal. */
function externalHrefOf(artifact: CardArtifact): string | null {
  if (artifact.app?.name) {
    const key = artifact.app.version ? `${artifact.app.name}@${artifact.app.version}` : artifact.app.name;
    return `?app=${encodeURIComponent(key)}`;
  }
  if (artifact.url) {
    if (/^\/(jobs|artifacts)\//.test(artifact.url)) {
      const clean = artifact.url.split(/[?#]/, 1)[0]!;
      return `?artifact=${encodeURIComponent(clean)}&title=${encodeURIComponent(artifact.title)}`;
    }
    return artifact.url;
  }
  return null;
}

export function ArtifactPreviewModal({
  artifact,
  onClose,
}: {
  artifact: CardArtifact;
  onClose: () => void;
}) {
  const host = useHost();
  const [fullScreen, setFullScreen] = useState(false);

  const kind = useMemo(() => normalizeArtifactKind(artifact), [artifact]);
  const kindLabel = useMemo(() => artifactKindLabel(artifact), [artifact]);
  const fileRef = useMemo(() => fileRefOf(artifact), [artifact]);
  const externalHref = useMemo(() => externalHrefOf(artifact), [artifact]);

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

  const openExternal = () => {
    if (externalHref) void host.openLink(externalHref);
  };
  const openJob = () => {
    if (artifact.job) void host.openLink(`/jobs/${encodeURIComponent(artifact.job)}`);
  };

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <div
      className="art-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={artifact.title}
      data-testid="art-preview-modal"
      onClick={onClose}
      onPointerDown={stop}
      onWheel={stop}
    >
      <div
        className={`art-modal${fullScreen ? " art-modal-full" : ""}`}
        onClick={stop}
      >
        <header className="art-modal-head">
          <div className="art-modal-title-wrap">
            <span className="art-modal-icon">
              <ArtifactIcon artifact={artifact} />
            </span>
            <div className="art-modal-titles">
              <h2 className="art-modal-title">{artifact.title}</h2>
              <div className="art-modal-sub">
                <span className="art-modal-kind">{kindLabel}</span>
                {artifact.jobTitle && (
                  <span className="art-modal-job" title={artifact.jobTitle}>
                    · {artifact.jobTitle}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="art-modal-actions">
            <button
              type="button"
              className="art-modal-btn"
              data-testid="art-preview-fullscreen"
              title={fullScreen ? "Exit full screen" : "Full screen"}
              aria-label={fullScreen ? "Exit full screen" : "Full screen"}
              onClick={() => setFullScreen((v) => !v)}
            >
              {fullScreen ? <Minimize2 className="art-ico" /> : <Maximize2 className="art-ico" />}
              <span>{fullScreen ? "Restore" : "Full screen"}</span>
            </button>
            {externalHref && (
              <button
                type="button"
                className="art-modal-btn"
                data-testid="art-preview-open"
                title="Open in new view"
                onClick={openExternal}
              >
                <ExternalLink className="art-ico" />
                <span>Open</span>
              </button>
            )}
            {artifact.job && (
              <button
                type="button"
                className="art-modal-btn"
                data-testid="art-preview-job"
                title="Jump to the job that produced this"
                onClick={openJob}
              >
                <Briefcase className="art-ico" />
                <span>Job</span>
              </button>
            )}
            <button
              type="button"
              className="art-modal-close"
              data-testid="art-preview-close"
              aria-label="Close preview"
              title="Close (Esc)"
              onClick={onClose}
            >
              <X className="art-ico" />
            </button>
          </div>
        </header>

        <div className="art-modal-body">
          {kind === "app" && artifact.app?.name ? (
            <div className="art-modal-card-view" data-testid="art-preview-app">
              <div className="art-card-badge">
                <AppWindow className="art-ico" />
                <span>Published app · {artifact.app.name}{artifact.app.version ? ` (${artifact.app.version})` : ""}</span>
              </div>
              <h3>{artifact.title}</h3>
              {artifact.summary && <p className="art-card-summary">{artifact.summary}</p>}
              <div className="art-card-cta">
                {externalHref && (
                  <button type="button" className="sb-btn sb-primary" onClick={openExternal}>
                    Open app ↗
                  </button>
                )}
                {artifact.job && (
                  <button type="button" className="sb-btn" onClick={openJob}>
                    View job
                  </button>
                )}
              </div>
            </div>
          ) : kind === "pull_request" ? (
            <div className="art-modal-card-view" data-testid="art-preview-pr">
              <div className="art-card-badge">
                <GitPullRequest className="art-ico" />
                <span>
                  {artifact.pr?.repo ?? "Pull request"}
                  {artifact.pr?.number ? ` #${artifact.pr.number}` : ""}
                  {artifact.pr?.state ? ` · ${artifact.pr.state}` : ""}
                </span>
              </div>
              <h3>{artifact.title}</h3>
              {artifact.summary && <p className="art-card-summary">{artifact.summary}</p>}
              {artifact.pr && artifact.pr.failing.length > 0 && (
                <p className="sb-need">Failing checks: {artifact.pr.failing.join(", ")}</p>
              )}
              <div className="art-card-cta">
                {externalHref && (
                  <button type="button" className="sb-btn sb-primary" onClick={openExternal}>
                    Open pull request ↗
                  </button>
                )}
                {artifact.job && (
                  <button type="button" className="sb-btn" onClick={openJob}>
                    View job
                  </button>
                )}
              </div>
            </div>
          ) : fileRef ? (
            <FileDeliverableBody
              artifact={artifact}
              kind={kind}
              rel={fileRef.rel}
              fileJob={fileRef.job}
              onOpenExternal={externalHref ? openExternal : undefined}
            />
          ) : (
            <div className="art-modal-card-view" data-testid="art-preview-link">
              <div className="art-card-badge">
                <ExternalLink className="art-ico" />
                <span>{kindLabel}</span>
              </div>
              <h3>{artifact.title}</h3>
              {artifact.summary && <p className="art-card-summary">{artifact.summary}</p>}
              {artifact.url && <p className="art-card-url">{artifact.url}</p>}
              <div className="art-card-cta">
                {externalHref && (
                  <button type="button" className="sb-btn sb-primary" onClick={openExternal}>
                    Open link ↗
                  </button>
                )}
                {artifact.job && (
                  <button type="button" className="sb-btn" onClick={openJob}>
                    View job
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

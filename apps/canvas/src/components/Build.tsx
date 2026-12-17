// Where a card's build is: the jobs and Jamie chats linked to it (manually or
// automatically), their pull requests with failing checks, what they delivered,
// the other work linked to it, its architecture, a searchable picker to link a
// chat or job, and — on a feature with an architecture — Implement, which starts
// the job that builds it through the `implement` workflow.
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useHost, useStrutClient } from "@strut/kit";
import { toast } from "sonner";
import type { Card } from "../lib/plan";
import { runToEnd, useLinkable, type CardArtifact, type CardJob, type CardLink, type CardWork } from "../lib/read";
import { artifactKindLabel, artifactReactKey, curateArtifacts } from "../lib/artifacts";
import type { Architecture } from "../lib/why";
import type { Act } from "./Details";
import { ArtifactIcon } from "./ArtifactPreviewModal";
import { newSession } from "./Jamie";
import { showBuildSummary } from "../lib/details";

const STATE: Record<string, string> = { running: "working", done: "finished", failed: "failed", idle: "idle" };

type BuildsIn = "repo" | "strut";
/** What Implement would start: the job's title, where it builds, and in which repositories. */
interface Preview {
  title: string;
  builds_in: BuildsIn;
  repos: string[];
}

const dotClass = (state?: string) =>
  `sb-dot${state === "running" ? " sb-s-prog" : state === "failed" ? " sb-s-block" : state === "done" ? " sb-s-done" : ""}`;

const chatUrlOf = (session: string) => `?app=strut/jamie&input=session%3D${encodeURIComponent(session)}`;

/** Parse a pasted Jamie chat URL, job URL, or raw ID for the manual fallback in the picker. */
function parsePastedWork(raw: string): { kind: "chat" | "job" | "either"; id: string } | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  // Job URL: /jobs/<id> or https://.../jobs/<id>
  const jobMatch = /\/jobs\/([^/?#]+)/.exec(s);
  if (jobMatch) return { kind: "job", id: decodeURIComponent(jobMatch[1]!) };
  // Jamie chat URL: ?app=strut/jamie&input=session%3D<id> or input=session=<id>
  try {
    const u = new URL(s, "https://local.invalid");
    const inp = u.searchParams.get("input") ?? "";
    const sessParam = u.searchParams.get("session");
    if (sessParam) return { kind: "chat", id: sessParam };
    const m = /(?:^|&)session=([^&]+)/.exec(inp);
    if (m) return { kind: "chat", id: decodeURIComponent(m[1]!) };
  } catch {
    // fall through to regex
  }
  const sessMatch = /session(?:=|%3D)([^&#\s]+)/i.exec(s);
  if (sessMatch) {
    try {
      return { kind: "chat", id: decodeURIComponent(sessMatch[1]!) };
    } catch {
      return { kind: "chat", id: sessMatch[1]! };
    }
  }
  if (/^canvas-[a-z0-9-]+$/i.test(s)) return { kind: "chat", id: s };
  // UUID-like or slash-delimited session ID
  if (s.length >= 6) return { kind: "either", id: s };
  return null;
}

export function BuildPanel({
  card,
  work,
  jobs,
  links,
  artifacts,
  architecture,
  loading,
  act,
  onOpenChat,
  onPreviewArtifact,
  hideArchitecture,
}: {
  card: Card;
  work?: CardWork;
  jobs: CardJob[];
  links: CardLink[];
  artifacts?: CardArtifact[];
  architecture?: Architecture;
  loading?: boolean;
  act?: Act;
  onOpenChat?: (session: string) => void;
  onPreviewArtifact?: (artifact: CardArtifact) => void;
  hideArchitecture?: boolean;
}) {
  const host = useHost();
  const client = useStrutClient();
  const [starting, setStarting] = useState(false);
  const [showArch, setShowArch] = useState(false);
  const [showInternal, setShowInternal] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "chat" | "job">("all");
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [unlinkingKey, setUnlinkingKey] = useState<string | null>(null);

  useEffect(() => {
    setPickerOpen(false);
    setShowInternal(false);
    setQuery("");
    setDebouncedQuery("");
    setFilter("all");
  }, [card.id]);

  useEffect(() => {
    if (!pickerOpen) return;
    const t = window.setTimeout(() => setDebouncedQuery(query), 200);
    return () => window.clearTimeout(t);
  }, [query, pickerOpen]);

  const linkable = useLinkable(debouncedQuery, filter, pickerOpen);

  const open = (url?: string | null) => url && host.openLink(url);
  const chats = useMemo(() => links.filter((l) => l.kind === "chat"), [links]);
  const other = useMemo(() => links.filter((l) => l.kind !== "job" && l.kind !== "chat"), [links]);
  const linkedChatIds = useMemo(() => new Set(chats.map((c) => c.session ?? c.id ?? "").filter(Boolean)), [chats]);
  const linkedJobIds = useMemo(() => new Set(jobs.map((j) => j.job)), [jobs]);

  const parsedPaste = useMemo(() => parsePastedWork(query), [query]);

  /** First what it would start (a dry run of `implement`), then — on the person's yes — the job itself. */
  const look = async (builds_in?: BuildsIn) => {
    setStarting(true);
    try {
      const out = await runToEnd(client, "stadeum/canvas/implement", { feature: card.id, dry_run: true, ...(builds_in ? { builds_in } : {}) });
      setPreview({
        title: String(out["title"] ?? card.title),
        builds_in: out["builds_in"] === "strut" ? "strut" : "repo",
        repos: Array.isArray(out["repos"]) ? (out["repos"] as unknown[]).map(String) : [],
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { duration: 10_000 });
    } finally {
      setStarting(false);
    }
  };
  const implement = async (p: Preview) => {
    setStarting(true);
    setPreview(null);
    const id = `impl:${card.id}`;
    toast.loading(p.builds_in === "strut" ? "Starting a builder job" : "Starting a Code Change job", { id });
    try {
      const out = await runToEnd(client, "stadeum/canvas/implement", { feature: card.id, builds_in: p.builds_in }, `impl:${card.id}`);
      toast.success(String(out["text"] ?? "Job started."), { id });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id, duration: 10_000 });
    } finally {
      setStarting(false);
    }
  };

  const linkOne = async (kind: "chat" | "job", id: string, title?: string) => {
    if (!act || linkingId) return;
    setLinkingId(`${kind}:${id}`);
    try {
      const res = await act(
        { op: "link_work", ref_id: card.id, kind, value: id, ...(title ? { text: title } : {}) },
        `Linking ${kind === "chat" ? "chat" : "job"}`,
      );
      if (res) {
        setPickerOpen(false);
        setQuery("");
        setDebouncedQuery("");
      }
    } finally {
      setLinkingId(null);
    }
  };

  const startNewChat = async () => {
    if (!act || linkingId) return;
    const session = newSession();
    setLinkingId(`chat:${session}`);
    try {
      const res = await act(
        { op: "link_work", ref_id: card.id, kind: "chat", value: session, text: card.title },
        "Starting new chat",
      );
      if (res) {
        setPickerOpen(false);
        setQuery("");
        setDebouncedQuery("");
        onOpenChat?.(session);
      }
    } finally {
      setLinkingId(null);
    }
  };

  const unlinkOne = async (kind: "chat" | "job", id: string) => {
    if (!act || unlinkingKey) return;
    const key = `${kind}:${id}`;
    setUnlinkingKey(key);
    try {
      await act({ op: "unlink_work", ref_id: card.id, kind, value: id }, `Unlinking ${kind === "chat" ? "chat" : "job"}`);
    } finally {
      setUnlinkingKey(null);
    }
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Escape") setPickerOpen(false);
  };

  const pickerChats = linkable.data?.chats ?? [];
  const pickerJobs = linkable.data?.jobs ?? [];
  const hasPasteFallback =
    !!parsedPaste &&
    !(
      (parsedPaste.kind !== "job" && pickerChats.some((c) => c.session === parsedPaste.id)) ||
      (parsedPaste.kind !== "chat" && pickerJobs.some((j) => j.job === parsedPaste.id))
    );

  const rawArtifacts = useMemo(() => {
    const list = artifacts && artifacts.length > 0 ? artifacts : work?.artifacts ?? [];
    // Pull requests have their own dedicated section right above Deliverables when present on `work.prs`.
    return list.filter((a) => !(a.kind === "pull_request" && (work?.prs.length ?? 0) > 0));
  }, [artifacts, work?.artifacts, work?.prs.length]);
  const curated = useMemo(() => curateArtifacts(rawArtifacts), [rawArtifacts]);

  const hasAnyWork =
    showBuildSummary(work) ||
    chats.length > 0 ||
    jobs.length > 0 ||
    (work?.prs.length ?? 0) > 0 ||
    curated.items.length > 0 ||
    curated.internal.length > 0 ||
    other.length > 0;

  return (
    <>
      {loading && <span className="sb-meta">Reading its build…</span>}
      {architecture && !hideArchitecture && (
        <>
          <span className="sb-meta">Architecture</span>
          <button type="button" className="sb-link" onClick={() => setShowArch((v) => !v)}>
            {architecture.name}
          </button>
          {showArch && architecture.description && <p className="ic-pre">{architecture.description}</p>}
          {showArch && architecture.diagram && <pre className="ic-diagram">{architecture.diagram}</pre>}
        </>
      )}
      {showBuildSummary(work) && work && (
        <>
          <span className="sb-meta">Build</span>
          <p className={work.state === "blocked" ? "sb-need" : ""}>{work.line}</p>
        </>
      )}
      {!loading && !hasAnyWork && <p className="sb-quiet">No linked chats, jobs, or pull requests yet.</p>}
      {chats.length > 0 && (
        <>
          <span className="sb-meta">Jamie chats · {chats.length}</span>
          <ul className="sb-kids sb-work-list">
            {chats.map((l, i) => {
              const session = l.session ?? l.id ?? "";
              const url = l.url ?? (session ? chatUrlOf(session) : null);
              const isCanvasChat = session.startsWith("canvas-") && !!onOpenChat;
              const byTag = l.by === "auto" ? "auto" : l.by === "person" ? "manual" : null;
              const runningJobs = (l.jobs ?? []).filter((j) => j.state === "running").length;
              return (
                <li key={session || i} title={l.why ?? undefined} data-testid="ic-linked-chat">
                  <i className={dotClass(l.state)} title={STATE[l.state ?? ""] ?? l.state ?? "chat"} />
                  <span className="sb-work-item">
                    <span className="sb-work-main">
                      {isCanvasChat ? (
                        <button type="button" className="sb-link" onClick={() => onOpenChat!(session)}>
                          {l.title ?? session}
                        </button>
                      ) : url ? (
                        <button type="button" className="sb-link" onClick={() => open(url)}>
                          {l.title ?? session}
                        </button>
                      ) : (
                        <span>{l.title ?? session}</span>
                      )}
                      {isCanvasChat && url && (
                        <button
                          type="button"
                          className="sb-ext-btn"
                          title="Open in Jamie"
                          aria-label={`Open ${l.title ?? session} in Jamie`}
                          onClick={() => open(url)}
                        >
                          Open in Jamie ↗
                        </button>
                      )}
                      <small className="sb-quiet">
                        {l.state && l.state !== "idle" ? ` · ${STATE[l.state] ?? l.state}` : ""}
                        {byTag ? ` · ${byTag}` : ""}
                        {runningJobs > 0 ? ` · ${runningJobs} job${runningJobs === 1 ? "" : "s"} working` : ""}
                      </small>
                    </span>
                    {act && session && (
                      <button
                        type="button"
                        className="sb-unlink"
                        aria-label={`Unlink chat ${l.title ?? session}`}
                        title="Unlink chat"
                        data-testid="ic-unlink-work"
                        disabled={unlinkingKey === `chat:${session}`}
                        onClick={() => void unlinkOne("chat", session)}
                      >
                        ×
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {jobs.length > 0 && (
        <>
          <span className="sb-meta">Jobs · {jobs.length}</span>
          <ul className="sb-kids sb-work-list">
            {jobs.map((j) => (
              <li key={j.job} data-testid="ic-linked-job">
                <i className={dotClass(j.state)} title={STATE[j.state]} />
                <span className="sb-work-item">
                  <span className="sb-work-main">
                    <button type="button" className="sb-link" onClick={() => open(`/jobs/${encodeURIComponent(j.job)}`)}>
                      {j.title}
                    </button>
                    <small className="sb-quiet">
                      {" "}
                      · {STATE[j.state] ?? j.state}
                      {j.via === "title" ? " · auto" : j.via === "card" ? " · manual" : ""}
                    </small>
                  </span>
                  {act && (
                    <button
                      type="button"
                      className="sb-unlink"
                      aria-label={`Unlink job ${j.title}`}
                      title="Unlink job"
                      data-testid="ic-unlink-work"
                      disabled={unlinkingKey === `job:${j.job}`}
                      onClick={() => void unlinkOne("job", j.job)}
                    >
                      ×
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {work && work.prs.length > 0 && (
        <>
          <span className="sb-meta">Pull requests · {work.prs.length}</span>
          <ul className="sb-kids">
            {work.prs.map((p, i) => (
              <li key={`${p.url}-${i}`}>
                <i className={`sb-dot${p.state === "merged" ? " sb-s-done" : p.failing.length ? " sb-s-block" : p.state === "open" || p.state === "draft" ? " sb-s-prog" : ""}`} />
                <span>
                  <button type="button" className="sb-link" onClick={() => open(p.url)}>
                    {p.repo ?? "PR"}
                    {p.number ? ` #${p.number}` : ""}
                  </button>
                  <small className="sb-quiet"> · {p.state}</small>
                  {p.failing.length > 0 && <small className="sb-need"> · failing: {p.failing.join(", ")}</small>}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {(curated.items.length > 0 || curated.internal.length > 0) && (
        <div className="sb-deliverables" data-testid="ic-work-artifacts">
          <span className="sb-meta">
            Deliverables{curated.items.length > 0 ? ` · ${curated.items.length}` : ""}
          </span>
          {curated.items.length > 0 && (
            <ul className="sb-kids sb-work-list">
              {curated.items.map((a) => (
                <li key={artifactReactKey(a)} data-testid="ic-work-artifact-item">
                  <span className="sb-art-ico">
                    <ArtifactIcon artifact={a} />
                  </span>
                  <span className="sb-work-item">
                    <span className="sb-work-main">
                      <button
                        type="button"
                        className="sb-link"
                        title={a.summary ?? a.title}
                        onClick={() => (onPreviewArtifact ? onPreviewArtifact(a) : open(a.url))}
                      >
                        {a.title}
                      </button>
                      <small className="sb-quiet"> · {artifactKindLabel(a)}</small>
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {curated.internal.length > 0 && (
            <div className="sb-internal-wrap">
              <button
                type="button"
                className="sb-ext-btn"
                data-testid="ic-toggle-internal-artifacts"
                onClick={() => setShowInternal((v) => !v)}
              >
                {showInternal
                  ? "Hide internal items"
                  : `Show ${curated.internal.length} internal ${curated.internal.length === 1 ? "item" : "items"}`}
              </button>
              {showInternal && (
                <ul className="sb-kids sb-work-list sb-internal-list">
                  {curated.internal.map((a) => (
                    <li key={artifactReactKey(a)}>
                      <span className="sb-art-ico">
                        <ArtifactIcon artifact={a} />
                      </span>
                      <span className="sb-work-item">
                        <span className="sb-work-main">
                          <button
                            type="button"
                            className="sb-link"
                            onClick={() => (onPreviewArtifact ? onPreviewArtifact(a) : open(a.url))}
                          >
                            {a.title}
                          </button>
                          <small className="sb-quiet"> · {a.label || artifactKindLabel(a)}</small>
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {other.length > 0 && (
        <>
          <span className="sb-meta">Linked work · {other.length}</span>
          <ul className="sb-kids">
            {other.map((l, i) => (
              <li key={i} title={l.why ?? undefined}>
                <i className="sb-dot" />
                <span>
                  {l.url ? (
                    <button type="button" className="sb-link" onClick={() => open(l.url)}>
                      {l.title ?? l.kind}
                    </button>
                  ) : (
                    <span>{l.title ?? l.workflow ?? (l.run ? `Run ${l.run}` : l.kind)}</span>
                  )}
                  <small className="sb-quiet"> · {l.kind}</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {act && !card.pencil && (
        <div className="sb-link-wrap">
          {!pickerOpen ? (
            <button type="button" className="sb-btn sb-small" data-testid="ic-link-work-btn" onClick={() => setPickerOpen(true)}>
              + Link chat or job
            </button>
          ) : (
            <div className="sb-link-picker" data-testid="ic-link-picker">
              <div className="sb-link-picker-head">
                <input
                  type="text"
                  autoFocus
                  value={query}
                  placeholder="Search chats & jobs, or paste URL / ID"
                  aria-label="Search chats or jobs to link"
                  data-testid="ic-link-search"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={onSearchKey}
                />
                <button type="button" className="sb-unlink" aria-label="Close picker" onClick={() => setPickerOpen(false)}>
                  ×
                </button>
              </div>
              <div className="sb-link-tabs" role="tablist" aria-label="Filter linkable work">
                {(["all", "chat", "job"] as const).map((k) => (
                  <button key={k} type="button" role="tab" aria-selected={filter === k} className={`sb-link-tab${filter === k ? " sb-link-tab-on" : ""}`} onClick={() => setFilter(k)}>
                    {k === "all" ? "All" : k === "chat" ? "Chats" : "Jobs"}
                  </button>
                ))}
              </div>
              <div className="sb-link-results">
                {filter !== "job" && (
                  <button
                    type="button"
                    className="sb-link-option sb-link-new-chat"
                    disabled={!!linkingId}
                    data-testid="ic-start-new-chat"
                    onClick={() => void startNewChat()}
                  >
                    <span className="sb-link-new-icon" aria-hidden="true">
                      +
                    </span>
                    <span className="sb-link-option-title">Start new chat</span>
                    <small className="sb-quiet">Linked to this card</small>
                  </button>
                )}
                {linkable.isLoading && <p className="sb-quiet">Loading recent chats and jobs…</p>}
                {linkable.error && <p className="sb-need">Could not load chats/jobs.</p>}
                {hasPasteFallback && parsedPaste && (
                  <div className="sb-link-paste" data-testid="ic-link-paste">
                    <small className="sb-quiet">Link by ID: {parsedPaste.id}</small>
                    <span className="sb-row-btns">
                      {(parsedPaste.kind === "chat" || parsedPaste.kind === "either") && (
                        <button
                          type="button"
                          className="sb-btn sb-small"
                          disabled={!!linkingId || linkedChatIds.has(parsedPaste.id)}
                          data-testid="ic-link-paste-chat"
                          onClick={() => void linkOne("chat", parsedPaste.id)}
                        >
                          {linkedChatIds.has(parsedPaste.id) ? "Chat linked" : "Link as chat"}
                        </button>
                      )}
                      {(parsedPaste.kind === "job" || parsedPaste.kind === "either") && (
                        <button
                          type="button"
                          className="sb-btn sb-small"
                          disabled={!!linkingId || linkedJobIds.has(parsedPaste.id)}
                          data-testid="ic-link-paste-job"
                          onClick={() => void linkOne("job", parsedPaste.id)}
                        >
                          {linkedJobIds.has(parsedPaste.id) ? "Job linked" : "Link as job"}
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {pickerChats.length > 0 && (
                  <>
                    <span className="sb-meta">Chats</span>
                    {pickerChats.map((c) => {
                      const already = linkedChatIds.has(c.session);
                      return (
                        <button
                          key={c.session}
                          type="button"
                          className="sb-link-option"
                          disabled={already || !!linkingId}
                          data-testid="ic-link-option-chat"
                          onClick={() => void linkOne("chat", c.session, c.title)}
                        >
                          <i className={dotClass(c.state)} />
                          <span className="sb-link-option-title">{c.title}</span>
                          <small className="sb-quiet">{already ? "Linked" : STATE[c.state] ?? c.state}</small>
                        </button>
                      );
                    })}
                  </>
                )}
                {pickerJobs.length > 0 && (
                  <>
                    <span className="sb-meta">Jobs</span>
                    {pickerJobs.map((j) => {
                      const already = linkedJobIds.has(j.job);
                      return (
                        <button
                          key={j.job}
                          type="button"
                          className="sb-link-option"
                          disabled={already || !!linkingId}
                          data-testid="ic-link-option-job"
                          onClick={() => void linkOne("job", j.job, j.title)}
                        >
                          <i className={dotClass(j.state)} />
                          <span className="sb-link-option-title">{j.title}</span>
                          <small className="sb-quiet">{already ? "Linked" : STATE[j.state] ?? j.state}</small>
                        </button>
                      );
                    })}
                  </>
                )}
                {!linkable.isLoading && !pickerChats.length && !pickerJobs.length && !hasPasteFallback && (
                  <p className="sb-quiet">No matching chats or jobs. Paste a URL or ID to link directly.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {card.role === "work" && architecture && !preview && (
        <button type="button" className="sb-btn sb-primary" disabled={starting} onClick={() => void look()}>
          {starting ? "Reading…" : "Implement"}
        </button>
      )}
      {preview && (
        <div className="sb-pencil-box" data-testid="ic-implement-confirm">
          <p>{preview.builds_in === "strut" ? "Starts a builder job on this server." : `Starts a Code Change job${preview.repos.length ? ` in ${preview.repos.map((r) => r.replace(/^https:\/\/(www\.)?github\.com\//, "")).join(", ")}` : ""}.`}</p>
          <button type="button" className="sb-link sb-quiet" disabled={starting} onClick={() => void look(preview.builds_in === "strut" ? "repo" : "strut")}>
            {preview.builds_in === "strut" ? "Change code in a repository instead" : "Build it on this server instead"}
          </button>
          <span className="sb-row-btns">
            <button type="button" className="sb-btn sb-small" disabled={starting} onClick={() => void implement(preview)}>
              Start the job
            </button>
            <button type="button" className="sb-btn sb-small" onClick={() => setPreview(null)}>
              Cancel
            </button>
          </span>
        </div>
      )}
    </>
  );
}

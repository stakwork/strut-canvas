// Pure helpers for curating, deduplicating, and classifying job deliverables
// surfaced on Infinite Canvas (board pills + card detail panel + preview modal).

export interface CardArtifactPr {
  url?: string | null;
  repo?: string | null;
  number?: number | null;
  state: string;
  failing: string[];
  title?: string;
}

export interface CardArtifactApp {
  name: string;
  version?: string;
  hash?: string;
  input?: Record<string, string>;
}

export interface CardArtifact {
  id: string;
  kind: string;
  title: string;
  url?: string | null;
  path?: string | null;
  summary?: string | null;
  label?: string | null;
  app?: CardArtifactApp | null;
  content?: unknown;
  job: string;
  jobTitle?: string;
  runId?: string | null;
  workflow?: string | null;
  at?: string | null;
  pr?: CardArtifactPr | null;
}

export type ArtifactKind =
  | "html"
  | "pdf"
  | "image"
  | "app"
  | "walkthrough"
  | "pull_request"
  | "diff"
  | "code"
  | "markdown"
  | "text"
  | "table"
  | "video"
  | "audio"
  | "url";

const CANVAS_APP_NAME = "stadeum/canvas/canvas";

function stripQueryHash(url: string): string {
  const base = url.split(/[?#]/, 1)[0] ?? url;
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
}

/** Extract `{ job, rel }` when an artifact points to a served job file (`/jobs/<job>/files/<rel>`) or carries a relative `path`. */
export function fileRefOf(a: Pick<CardArtifact, "url" | "path" | "job">): { job: string; rel: string } | null {
  if (a.url) {
    const clean = a.url.split(/[?#]/, 1)[0] ?? "";
    const m = /^\/jobs\/([^/]+)\/files\/(.+)$/.exec(clean);
    if (m) {
      return { job: decodeURIComponent(m[1]!), rel: decodeURIComponent(m[2]!).replace(/^\/+/, "") };
    }
  }
  if (a.path && a.job) {
    return { job: a.job, rel: a.path.replace(/^\/+/, "") };
  }
  return null;
}

/** True for canvas self-reference artifacts (like `canvas-*` app links, Infinite Canvas itself, `prd.json`, and captchas). */
export function isCanvasSelfReference(a: Pick<CardArtifact, "id" | "kind" | "url" | "path" | "app">): boolean {
  const id = (a.id ?? "").trim().toLowerCase();
  const kind = (a.kind ?? "").trim().toLowerCase();
  const path = (a.path ?? "").trim().toLowerCase();
  const url = (a.url ?? "").trim().toLowerCase();

  // Internal canvas card links (canvas-Feature-..., canvas-Milestone-..., etc.)
  if (id.startsWith("canvas-")) return true;

  // Recursive self-links to Infinite Canvas itself
  if (a.app?.name?.toLowerCase() === CANVAS_APP_NAME) return true;
  if (id === CANVAS_APP_NAME) return true;
  if (url.includes("/apps/stadeum%2fcanvas%2fcanvas/") || url.includes("/apps/stadeum/canvas/canvas/")) return true;

  // Internal PRD files already represented on the canvas
  if (kind === "prd" || id === "prd") return true;
  if (path === "prd.json" || path.endsWith("/prd.json")) return true;
  if (url.endsWith("/prd.json") || url.includes("/prd.json?")) return true;

  // Transient captcha cards
  if (kind === "captcha") return true;

  return false;
}

/** Classify an artifact into a canonical display/preview kind. */
export function normalizeArtifactKind(a: Pick<CardArtifact, "kind" | "path" | "url" | "app">): ArtifactKind {
  const raw = (a.kind ?? "").trim().toLowerCase();
  const target = (a.path || (a.url ? stripQueryHash(a.url) : "")).toLowerCase();

  if (raw === "pull_request" || raw === "pr") return "pull_request";
  if (raw === "app" || a.app?.name) return "app";
  if (raw === "walkthrough" || target.endsWith("walkthrough.json")) return "walkthrough";
  if (raw === "html" || /\.html?$/i.test(target)) return "html";
  if (raw === "pdf" || /\.pdf$/i.test(target)) return "pdf";
  if (raw === "image" || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(target)) return "image";
  if (raw === "video" || /\.(mp4|webm|mov|m4v)$/i.test(target)) return "video";
  if (raw === "audio" || /\.(mp3|wav|ogg|m4a|flac)$/i.test(target)) return "audio";
  if (raw === "diff" || /\.(diff|patch)$/i.test(target)) return "diff";
  if (raw === "sheet" || raw === "table" || /\.(csv|tsv)$/i.test(target)) return "table";
  if (raw === "markdown" || raw === "md" || /\.(md|mdx|markdown)$/i.test(target)) return "markdown";
  if (raw === "code" || /\.(ts|tsx|js|jsx|py|go|rs|sh|yaml|yml|toml|sql|css|json)$/i.test(target)) return "code";
  if (raw === "text" || raw === "log" || raw === "docx" || raw === "redline" || /\.txt$/i.test(target)) return "text";
  return "url";
}

const KIND_LABELS: Record<ArtifactKind, string> = {
  html: "Prototype",
  pdf: "PDF",
  image: "Image",
  app: "App",
  walkthrough: "Walkthrough",
  pull_request: "PR",
  diff: "Diff",
  code: "Code",
  markdown: "Doc",
  text: "Doc",
  table: "Table",
  video: "Video",
  audio: "Audio",
  url: "Link",
};

/** Short, plain user-facing label for an artifact's kind. */
export function artifactKindLabel(a: Pick<CardArtifact, "kind" | "path" | "url" | "app" | "label">): string {
  const kind = normalizeArtifactKind(a);
  return KIND_LABELS[kind];
}

function timestampOf(at: string | null | undefined): number {
  if (!at) return 0;
  const t = Date.parse(at);
  return Number.isFinite(t) ? t : 0;
}

function dedupKeysOf(a: CardArtifact): string[] {
  const keys: string[] = [];
  const kind = normalizeArtifactKind(a);

  if (a.app?.name) {
    keys.push(`app:${a.app.name.toLowerCase()}`);
  }
  if (a.url) {
    keys.push(`url:${stripQueryHash(a.url).toLowerCase()}`);
  }
  const id = (a.id ?? "").trim().toLowerCase();
  if (id && id !== "pr" && id !== "index.html") {
    keys.push(`id:${kind}:${id}`);
  }
  const title = (a.title ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (title) {
    keys.push(`title:${kind}:${title}`);
  }
  return keys;
}

/** Prefer the owning job's entry when two artifacts point to the same file, else the newer timestamp. */
function artifactRank(a: CardArtifact): number {
  const ref = fileRefOf(a);
  const ownsFile = ref && ref.job === a.job ? 1 : 0;
  return timestampOf(a.at) * 10 + ownsFile;
}

export interface CuratedArtifacts {
  /** Genuine, deduplicated deliverables, newest first. */
  items: CardArtifact[];
  /** Filtered internal/canvas artifacts, deduplicated, for optional disclosure in the detail drawer. */
  internal: CardArtifact[];
}

/** Filter out canvas self-references and deduplicate artifacts so newer versions replace older ones. */
export function curateArtifacts(raw: readonly CardArtifact[] | undefined | null): CuratedArtifacts {
  if (!raw?.length) return { items: [], internal: [] };

  const dedup = (list: CardArtifact[]): CardArtifact[] => {
    // Stable sort newest-first (with owning-job preference on ties).
    const sorted = list
      .map((item, idx) => ({ item, idx, rank: artifactRank(item) }))
      .sort((a, b) => b.rank - a.rank || a.idx - b.idx)
      .map((x) => x.item);

    const seen = new Set<string>();
    const out: CardArtifact[] = [];
    for (const item of sorted) {
      const keys = dedupKeysOf(item);
      if (keys.some((k) => seen.has(k))) continue;
      for (const k of keys) seen.add(k);
      out.push(item);
    }
    return out;
  };

  const genuine: CardArtifact[] = [];
  const internal: CardArtifact[] = [];
  for (const a of raw) {
    if (!a || !a.title) continue;
    if (isCanvasSelfReference(a)) internal.push(a);
    else genuine.push(a);
  }

  return {
    items: dedup(genuine),
    internal: dedup(internal),
  };
}

/** Compact single-line title for canvas artifact pills. */
export function shortArtifactTitle(title: string, maxLen = 28): string {
  const clean = title.trim().replace(/\s+/g, " ");
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(8, maxLen - 1)).trimEnd()}…`;
}

/** Unique stable React key for a curated artifact. */
export function artifactReactKey(a: Pick<CardArtifact, "job" | "id" | "url" | "title">): string {
  return `${a.job}:${a.id}:${a.url ?? a.title}`;
}

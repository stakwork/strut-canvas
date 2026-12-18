// Resolve and linkify mentions of Infinite Canvas items (initiatives, milestones,
// features, brainstorms/questions, options, stories, requirements, briefs, and
// architectures) wherever their raw ref_ids or canvas deep-link URLs appear in
// chat replies, descriptions, briefs, stories, or brainstorm cards. Pure.
import type { Brainstorms } from "./brainstorm";
import type { Plan } from "./plan";
import type { Why } from "./why";

export type CanvasRefKind =
  | "initiative"
  | "milestone"
  | "feature"
  | "brainstorm"
  | "question"
  | "option"
  | "story"
  | "requirement"
  | "brief"
  | "architecture";

export interface CanvasRefItem {
  /** The node's own ref_id. */
  id: string;
  /** The id to navigate to (same as `id` except Architecture, which opens its owning card). */
  targetId: string;
  kind: CanvasRefKind;
  kindLabel: string;
  /** Human-readable display label for the link. */
  title: string;
  /** Full untrimmed title for tooltips / matching. */
  fullTitle: string;
}

export interface CanvasRefIndex {
  byId: ReadonlyMap<string, CanvasRefItem>;
  /** Exact normalized fullTitle -> CanvasRefItem (only when unambiguous). */
  byTitle: ReadonlyMap<string, CanvasRefItem>;
}

export const EMPTY_REFS: CanvasRefIndex = {
  byId: new Map(),
  byTitle: new Map(),
};

export const CANVAS_REF_SCHEME = "#canvas-ref:";

const UUID_SRC = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const UUID_EXACT = new RegExp(`^${UUID_SRC}$`, "i");
const UUID_FAST = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const truncate = (s: string, max = 64): string => {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
};

const normTitle = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[`*_"'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Build a lookup map of every live item on the canvas by its ref_id (lowercased) and exact title. */
export function buildCanvasRefIndex(
  plan?: Plan | null,
  b?: Brainstorms | null,
  why?: Why | null,
): CanvasRefIndex {
  const byId = new Map<string, CanvasRefItem>();
  const byTitle = new Map<string, CanvasRefItem | null>();
  const put = (item: CanvasRefItem) => {
    byId.set(item.id.toLowerCase(), item);
    const key = normTitle(item.fullTitle);
    if (key.length >= 4) {
      if (!byTitle.has(key)) byTitle.set(key, item);
      else byTitle.set(key, null); // ambiguous title
    }
  };

  if (plan) {
    for (const c of Object.values(plan.cards)) {
      const full = c.title.trim() || "Untitled";
      if (c.role === "goal") {
        put({ id: c.id, targetId: c.id, kind: "initiative", kindLabel: "Initiative", title: truncate(full, 68), fullTitle: full });
      } else if (c.role === "group") {
        const tag = Number.isFinite(c.seq) && c.seq < Number.MAX_SAFE_INTEGER ? `M${c.seq}` : "";
        const label = tag && !full.toLowerCase().startsWith(tag.toLowerCase()) ? `${tag} · ${full}` : full;
        put({ id: c.id, targetId: c.id, kind: "milestone", kindLabel: "Milestone", title: truncate(label, 68), fullTitle: full });
      } else {
        const parentId = plan.parent[c.id];
        const parentCard = parentId ? plan.cards[parentId] : undefined;
        const ms =
          parentCard && parentCard.role === "group" && Number.isFinite(parentCard.seq) && parentCard.seq < Number.MAX_SAFE_INTEGER
            ? `M${parentCard.seq}`
            : null;
        put({
          id: c.id,
          targetId: c.id,
          kind: "feature",
          kindLabel: ms ? `Feature (${ms})` : "Feature",
          title: truncate(full, 68),
          fullTitle: full,
        });
      }
    }
  }

  if (b) {
    for (const q of Object.values(b.asks)) {
      const full = q.text.trim() || "Brainstorm";
      const kind: CanvasRefKind = q.root ? "brainstorm" : "question";
      const kindLabel = q.root ? "Brainstorm" : "Question";
      put({
        id: q.id,
        targetId: q.id,
        kind,
        kindLabel,
        title: truncate(full, 64),
        fullTitle: full,
      });
    }
    for (const o of Object.values(b.choices)) {
      const full = o.text.trim() || "Option";
      put({
        id: o.id,
        targetId: o.id,
        kind: "option",
        kindLabel: "Option",
        title: truncate(full, 64),
        fullTitle: full,
      });
    }
  }

  if (why) {
    for (const s of Object.values(why.stories)) {
      const full = s.text.trim() || "Story";
      put({ id: s.id, targetId: s.id, kind: "story", kindLabel: "Story", title: truncate(full, 68), fullTitle: full });
    }
    for (const r of Object.values(why.requirements)) {
      const full = r.text.trim() || "Requirement";
      put({ id: r.id, targetId: r.id, kind: "requirement", kindLabel: "Requirement", title: truncate(full, 68), fullTitle: full });
    }
    for (const [goalId, briefId] of Object.entries(why.briefId)) {
      const goalTitle = plan?.cards[goalId]?.title?.trim();
      const full = goalTitle ? `${goalTitle} — Brief` : "Brief";
      put({ id: briefId, targetId: briefId, kind: "brief", kindLabel: "Brief", title: truncate(full, 68), fullTitle: full });
    }
    for (const [cardId, arch] of Object.entries(why.architecture)) {
      if (!arch.id) continue;
      const full = arch.name.trim() || "Architecture";
      put({ id: arch.id, targetId: cardId, kind: "architecture", kindLabel: "Architecture", title: truncate(full, 68), fullTitle: full });
    }
  }

  const cleanByTitle = new Map<string, CanvasRefItem>();
  for (const [k, v] of byTitle) {
    if (v) cleanByTitle.set(k, v);
  }
  return { byId, byTitle: cleanByTitle };
}

/** Look up a ref_id (case-insensitive) in the canvas index. */
export function lookupCanvasRef(refs: CanvasRefIndex, id: string): CanvasRefItem | undefined {
  return refs.byId.get(id.trim().toLowerCase());
}

/** Check if a string is a raw UUID. */
export function isRawUuid(text: string): boolean {
  return UUID_EXACT.test(text.trim());
}

/**
 * Parse a link href (custom `canvas-ref:<id>`, `?canvas=<id>`, `?at=<id>`,
 * `?ask=<id>`, `?focus=<id>`, `?ref=<id>`, `?node=<id>`, `?roadmap=<id>`, or
 * `?app=stadeum/canvas/canvas&input=at%3D<id>`) into a known CanvasRefItem.
 */
export function parseCanvasHref(href: string | undefined, refs: CanvasRefIndex): CanvasRefItem | null {
  if (!href || refs.byId.size === 0) return null;
  const trimmed = href.trim();
  if (trimmed.startsWith(CANVAS_REF_SCHEME)) {
    const id = decodeURIComponent(trimmed.slice(CANVAS_REF_SCHEME.length));
    return lookupCanvasRef(refs, id) ?? null;
  }
  if (trimmed.startsWith("canvas-ref:")) {
    const id = decodeURIComponent(trimmed.slice("canvas-ref:".length));
    return lookupCanvasRef(refs, id) ?? null;
  }

  const keys = ["ask", "at", "focus", "ref", "node", "canvas", "roadmap"];
  try {
    const u = new URL(trimmed, "https://local.invalid");
    const appParam = u.searchParams.get("app");
    // Only interpret ?app=... links if they point to Infinite Canvas.
    if (appParam && appParam !== "stadeum/canvas/canvas") return null;

    // Check top-level query params (?canvas=..., ?at=..., etc.).
    for (const k of keys) {
      const v = u.searchParams.get(k);
      if (v) {
        const hit = lookupCanvasRef(refs, v);
        if (hit) return hit;
      }
    }

    // Check nested `input=` param (?app=stadeum/canvas/canvas&input=at%3D<id>).
    const inputRaw = u.searchParams.get("input");
    if (inputRaw) {
      // `input` may be query-encoded (at=uuid&view=brainstorm) or JSON.
      if (inputRaw.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(inputRaw) as Record<string, unknown>;
          for (const k of keys) {
            const v = parsed[k];
            if (typeof v === "string") {
              const hit = lookupCanvasRef(refs, v);
              if (hit) return hit;
            }
          }
        } catch {
          // ignore malformed JSON
        }
      } else {
        const nested = new URLSearchParams(inputRaw);
        for (const k of keys) {
          const v = nested.get(k);
          if (v) {
            const hit = lookupCanvasRef(refs, v);
            if (hit) return hit;
          }
        }
      }
    }
  } catch {
    // ignore malformed URLs
  }
  return null;
}

export type RefTextToken =
  | { type: "text"; text: string }
  | { type: "ref"; item: CanvasRefItem; label: string };

// Matches a parenthetical or standalone canvas reference containing a UUID:
// 1. Parenthetical: ` (ref_id `uuid`)`, ` (root ref_id uuid)`, ` (id: uuid)`, ` (?canvas=uuid)`, ` (uuid)`
// 2. Standalone prefix + UUID: `ref_id `uuid``, `ref_id: uuid`, `root ref_id uuid`, `?canvas=uuid`
// 3. Inline code UUID: `` `uuid` ``
// 4. Bare UUID: `uuid`
const REF_MENTION_RE = new RegExp(
  [
    // Group 1: parenthetical mention (with optional leading whitespace handled in logic)
    `\\(\\s*(?:(?:root\\s+)?ref_id\\s*[:=]?\\s*|id\\s*[:=]\\s*|\\?(?:ask|at|focus|ref|node|canvas|roadmap)=)?\`?(${UUID_SRC})\`?\\s*\\)`,
    // Group 2: standalone prefixed mention (not inside parens)
    `(?:(?:root\\s+)?ref_id\\s*[:=]?\\s*|\\?(?:ask|at|focus|ref|node|canvas|roadmap)=)\`?(${UUID_SRC})\`?`,
    // Group 3: inline-code bare UUID
    `\`(${UUID_SRC})\``,
    // Group 4: bare UUID (not preceded/followed by word char or hyphen)
    `(?<![\\w-])(${UUID_SRC})(?![\\w-])`,
  ].join("|"),
  "gi",
);

/**
 * Check if the end of `prefix` already names `item` (e.g. `"LiveKit calls in Hive" `,
 * `**LiveKit calls in Hive** `, or `Stakwork Human Tasks `). If so, return the slice
 * start index in `prefix` and the matched display text so we can turn the title itself
 * into the link and drop the redundant `(raw-id)`.
 */
function matchPrecedingTitle(prefix: string, item: CanvasRefItem): { start: number; label: string } | null {
  const trailingSpace = /\s+$/.exec(prefix)?.[0] ?? "";
  if (!trailingSpace) return null;
  const trimmedEnd = prefix.slice(0, prefix.length - trailingSpace.length);

  // Case A: quoted or bolded title right before the parenthetical:
  //   "Some title"  |  “Some title”  |  'Some title'  |  **Some title**  |  `Some title`
  const wrapped = /(?:(\*\*|__)(.+?)\1|(["“])([^"”]+)["”]|'([^']+)'|`([^`]+)`)$/.exec(trimmedEnd);
  if (wrapped) {
    const inner = (wrapped[2] ?? wrapped[4] ?? wrapped[5] ?? wrapped[6] ?? "").trim();
    const innerNorm = normTitle(inner);
    const fullNorm = normTitle(item.fullTitle);
    const titleNorm = normTitle(item.title);
    if (innerNorm && (innerNorm === fullNorm || innerNorm === titleNorm || fullNorm.startsWith(innerNorm) || innerNorm.startsWith(fullNorm))) {
      return { start: trimmedEnd.length - wrapped[0].length, label: inner };
    }
  }

  // Case B: plain unquoted title right before the parenthetical (e.g. `Stakwork Human Tasks (?canvas=...)`)
  const full = item.fullTitle.trim();
  if (full.length >= 3 && trimmedEnd.length >= full.length) {
    const tail = trimmedEnd.slice(trimmedEnd.length - full.length);
    if (tail.toLowerCase() === full.toLowerCase()) {
      const before = trimmedEnd.length - full.length;
      if (before === 0 || /[\s:;,—–\-([{\/]/.test(trimmedEnd[before - 1]!)) {
        return { start: before, label: tail };
      }
    }
  }
  return null;
}

/**
 * When a parenthetical UUID is stale (no longer in `refs.byId`), check if the text
 * immediately before it names an unambiguous live item on the canvas by exact title
 * (e.g. `"Jamie shows the canvas live in the call" (stale-uuid)` or `Stakwork Human Tasks (?canvas=stale-uuid)`).
 */
function matchPrecedingLiveByTitle(
  prefix: string,
  refs: CanvasRefIndex,
): { start: number; label: string; item: CanvasRefItem } | null {
  const trailingSpace = /\s+$/.exec(prefix)?.[0] ?? "";
  if (!trailingSpace) return null;
  const trimmedEnd = prefix.slice(0, prefix.length - trailingSpace.length);

  // Case A: quoted or bolded title right before the parenthetical
  const wrapped = /(?:(\*\*|__)(.+?)\1|(["“])([^"”]+)["”]|'([^']+)'|`([^`]+)`)$/.exec(trimmedEnd);
  if (wrapped) {
    const inner = (wrapped[2] ?? wrapped[4] ?? wrapped[5] ?? wrapped[6] ?? "").trim();
    const item = refs.byTitle.get(normTitle(inner));
    if (item) return { start: trimmedEnd.length - wrapped[0].length, label: inner, item };
  }

  // Case B: plain unquoted title right before the parenthetical
  const lower = trimmedEnd.toLowerCase();
  for (const item of refs.byTitle.values()) {
    const full = item.fullTitle.trim();
    if (full.length < 4 || trimmedEnd.length < full.length) continue;
    if (lower.endsWith(full.toLowerCase())) {
      const before = trimmedEnd.length - full.length;
      if (before === 0 || /[\s:;,—–\-([{\/]/.test(trimmedEnd[before - 1]!)) {
        return { start: before, label: trimmedEnd.slice(before), item };
      }
    }
  }
  return null;
}

/**
 * Split plain text into alternating plain text segments and clickable canvas reference tokens.
 * Unknown UUIDs are left untouched as plain text (unless preceded by a live item's exact title in a parenthetical ref).
 */
export function tokenizeCanvasRefs(text: string, refs: CanvasRefIndex): RefTextToken[] {
  if (!text || refs.byId.size === 0 || !UUID_FAST.test(text)) {
    return text ? [{ type: "text", text }] : [];
  }

  const tokens: RefTextToken[] = [];
  let cursor = 0;
  REF_MENTION_RE.lastIndex = 0;

  for (let m = REF_MENTION_RE.exec(text); m !== null; m = REF_MENTION_RE.exec(text)) {
    const isParen = m[1] !== undefined;
    const rawId = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (!rawId) continue;
    const item = lookupCanvasRef(refs, rawId);
    const before = text.slice(cursor, m.index);

    if (!item) {
      // Stale/migrated parenthetical ID: try resolving the exact preceding title to a live item.
      if (isParen) {
        const fallback = matchPrecedingLiveByTitle(before, refs);
        if (fallback) {
          const keep = before.slice(0, fallback.start);
          if (keep) tokens.push({ type: "text", text: keep });
          tokens.push({ type: "ref", item: fallback.item, label: fallback.label });
          cursor = m.index + m[0].length;
        }
      }
      continue;
    }

    let label = item.title;

    if (isParen) {
      const matched = matchPrecedingTitle(before, item);
      if (matched) {
        const keep = before.slice(0, matched.start);
        if (keep) tokens.push({ type: "text", text: keep });
        label = matched.label;
        tokens.push({ type: "ref", item, label });
        cursor = m.index + m[0].length;
        continue;
      }
      if (before) tokens.push({ type: "text", text: before });
      tokens.push({ type: "ref", item, label });
      cursor = m.index + m[0].length;
      continue;
    }

    if (before) tokens.push({ type: "text", text: before });
    tokens.push({ type: "ref", item, label });
    cursor = m.index + m[0].length;
  }

  if (cursor < text.length) {
    tokens.push({ type: "text", text: text.slice(cursor) });
  }
  return tokens;
}

const escapeMdLinkText = (s: string) => s.replace(/[[\]\\]/g, (ch) => `\\${ch}`);

/**
 * Transform a markdown string so raw canvas ref_ids become markdown links `[Title](#canvas-ref:<id>)`,
 * skipping fenced code blocks and existing markdown links `[...](...)`.
 */
export function linkifyMarkdownRefs(markdown: string, refs: CanvasRefIndex): string {
  if (!markdown || refs.byId.size === 0 || !UUID_FAST.test(markdown)) return markdown;

  // Split by fenced code blocks (```...```) so code blocks are never altered.
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // fenced code block
      return linkifyMarkdownSegment(seg, refs);
    })
    .join("");
}

function linkifyMarkdownSegment(segment: string, refs: CanvasRefIndex): string {
  // Preserve existing markdown links `[label](url)` and bare http(s) URLs untouched
  // (the custom `a` renderer in CanvasMarkdown intercepts canvas deep links cleanly).
  const parts = segment.split(/(\[[^\]]*\]\([^)]+\)|https?:\/\/[^\s)<>]+)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // existing markdown link or bare URL
      const tokens = tokenizeCanvasRefs(part, refs);
      return tokens
        .map((t) =>
          t.type === "text"
            ? t.text
            : `[${escapeMdLinkText(t.label)}](${CANVAS_REF_SCHEME}${t.item.id})`,
        )
        .join("");
    })
    .join("");
}

// Explicit, serializable canvas view state data structure.
// Captures the viewer's exact canvas viewport (pan & zoom per view context), navigation location,
// selected UI elements, expanded/collapsed sections, filter toggles, and open panels so reloading
// or leaving and returning restores the exact state left behind, while gracefully handling deleted
// or missing graph items.

export const CANVAS_VIEW_STATE_KEY = "canvasViewState";
export const CANVAS_VIEW_STATE_VERSION = 1 as const;
export const HOME_BOARD = "all";
export const MAX_SAVED_CAMERAS = 30;
export const MAX_SAVED_TRAIL = 20;

export type DetailsTab = "overview" | "children" | "deps" | "work";
const VALID_TABS = new Set<DetailsTab>(["overview", "children", "deps", "work"]);

export type SavedCamera = {
  x: number;
  y: number;
  z: number;
};

export type SavedWhySheet = {
  open: boolean;
  story: string | null;
  requirement: string | null;
  briefExpanded: boolean;
};

export type SavedJamiePanel = {
  open: boolean;
  thread: string | null;
};

export type SavedDetailsState = {
  tab: DetailsTab;
  showArch: boolean;
};

export type CanvasViewState = {
  /** Schema version for forward-compatible migrations. */
  version: typeof CANVAS_VIEW_STATE_VERSION;
  /** Active board: "__home__" or an initiative ref_id. */
  board: string;
  /** Active brainstorm spatial view root question ref_id, or null on the map. */
  activeBrainstorm: string | null;
  /** Exact pan/zoom camera keyed by view context ("__home__", "goal:<id>", "brainstorm:<rootId>"). */
  cameras: Record<string, SavedCamera>;
  /** Selected card, brainstorm question, or option ref_id. */
  picked: string | null;
  /** Details panel state for the selected card. */
  details: SavedDetailsState;
  /** Whether the home map is expanded to show all initiatives. */
  everything: boolean;
  /** Whether the Brainstorms highlight filter is active on an initiative map. */
  brainstormFilter: boolean;
  /** Whether cross-milestone dependency arcs are shown. */
  showCrossArcs: boolean;
  /** Expanded brainstorm overflow popover anchor id, if any. */
  openOverflow: string | null;
  /** Expanded artifact overflow popover anchor id, if any. */
  openArtOverflow: string | null;
  /** Previewed option per question in brainstorm spatial view (questionId -> optionId). */
  brainstormPreviewByAsk: Record<string, string>;
  /** Why sheet open state, expanded story / traced requirement, and expanded brief. */
  whySheet: SavedWhySheet;
  /** Docked Jamie panel open state and active conversation session id. */
  jamie: SavedJamiePanel;
  /** Navigation back-trail of card or question ref_ids. */
  trail: string[];
  /** Overlay z-index stacking order (bottom to top). */
  overlayOrder: string[];
  /** Epoch ms when this snapshot was saved. */
  updatedAt: number;
};

export type LiveCanvasIndex = {
  /** Valid live (non-pencil) initiative ref_ids. */
  goalIds: ReadonlySet<string>;
  /** Valid live card ref_ids mapped to their role ("goal" | "group" | "work"). */
  cardRoles: ReadonlyMap<string, "goal" | "group" | "work">;
  /** Valid brainstorm question ref_ids. */
  askIds: ReadonlySet<string>;
  /** Valid brainstorm option ref_ids. */
  choiceIds: ReadonlySet<string>;
  /** Valid user story ref_ids per initiative ref_id. */
  storiesByGoal: Readonly<Record<string, readonly string[]>>;
  /** Valid requirement ref_ids mapped to their parent story ref_id (or null). */
  requirementToStory: ReadonlyMap<string, string | null>;
  /** Allowed overlay keys. */
  overlayKeys: readonly string[];
};

export type ResolvedCanvasViewState = {
  board: string;
  activeBrainstorm: string | null;
  /** Exact camera for the resolved view context, or null to fall back to fit(). */
  camera: SavedCamera | null;
  /** Prior map camera when restoring directly into a brainstorm spatial view. */
  savedMapCamera: SavedCamera | null;
  /** Full sanitized cameras map to retain in memory. */
  cameras: Record<string, SavedCamera>;
  picked: string | null;
  details: SavedDetailsState;
  everything: boolean;
  brainstormFilter: boolean;
  showCrossArcs: boolean;
  openOverflow: string | null;
  openArtOverflow: string | null;
  brainstormPreviewByAsk: Record<string, string>;
  whySheet: SavedWhySheet;
  jamie: SavedJamiePanel;
  trail: string[];
  overlayOrder: string[];
};

const DEEP_LINK_KEYS = ["present", "call", "view", "line", "ask", "at", "focus", "ref", "node", "canvas", "roadmap", "product", "subsystem"] as const;

export function hasDeepLinkNavigation(input: Record<string, string> | null | undefined): boolean {
  if (!input || typeof input !== "object") return false;
  for (const k of DEEP_LINK_KEYS) {
    const v = input[k];
    if (typeof v === "string" && v.trim().length > 0) return true;
  }
  return false;
}

export function cameraKey(board: string, activeBrainstorm: string | null): string {
  if (activeBrainstorm) return `brainstorm:${activeBrainstorm}`;
  if (!board || board === HOME_BOARD) return HOME_BOARD;
  return `goal:${board}`;
}

export function roundCamera(cam: SavedCamera | null | undefined): SavedCamera | null {
  if (!cam || typeof cam !== "object") return null;
  const { x, y, z } = cam;
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  if (z <= 0.01 || z > 10) return null;
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    z: Math.round(z * 10000) / 10000,
  };
}

export function upsertCamera(
  cameras: Record<string, SavedCamera>,
  key: string,
  cam: SavedCamera,
  max = MAX_SAVED_CAMERAS,
): Record<string, SavedCamera> {
  const clean = roundCamera(cam);
  if (!clean || !key) return cameras;
  const next: Record<string, SavedCamera> = {};
  const entries = Object.entries(cameras).filter(([k]) => k !== key);
  const start = Math.max(0, entries.length - (max - 1));
  for (let i = start; i < entries.length; i++) {
    const [k, v] = entries[i]!;
    next[k] = v;
  }
  next[key] = clean;
  return next;
}

function cleanId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t || t.startsWith("__pending_")) return null;
  return t;
}

function cleanStringRecord(raw: unknown, maxEntries = 50): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= maxEntries) break;
    const ck = cleanId(k);
    const cv = cleanId(v);
    if (ck && cv) {
      out[ck] = cv;
      count++;
    }
  }
  return out;
}

export function parseCanvasViewState(raw: unknown): CanvasViewState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r["version"] !== CANVAS_VIEW_STATE_VERSION) return null;

  const boardRaw = typeof r["board"] === "string" ? r["board"].trim() : HOME_BOARD;
  const board = !boardRaw || boardRaw.startsWith("__pending_") ? HOME_BOARD : boardRaw;
  const activeBrainstorm = cleanId(r["activeBrainstorm"]);

  const cameras: Record<string, SavedCamera> = {};
  if (r["cameras"] && typeof r["cameras"] === "object" && !Array.isArray(r["cameras"])) {
    const entries = Object.entries(r["cameras"] as Record<string, unknown>).slice(-MAX_SAVED_CAMERAS);
    for (const [k, v] of entries) {
      if (!k || k.includes("__pending_")) continue;
      const c = roundCamera(v as SavedCamera);
      if (c) cameras[k] = c;
    }
  }

  const picked = cleanId(r["picked"]);

  const detailsRaw = r["details"] && typeof r["details"] === "object" ? (r["details"] as Record<string, unknown>) : {};
  const tabRaw = detailsRaw["tab"];
  const tab: DetailsTab = typeof tabRaw === "string" && VALID_TABS.has(tabRaw as DetailsTab) ? (tabRaw as DetailsTab) : "overview";
  const showArch = detailsRaw["showArch"] === true;

  const whyRaw = r["whySheet"] && typeof r["whySheet"] === "object" ? (r["whySheet"] as Record<string, unknown>) : {};
  const whySheet: SavedWhySheet = {
    open: whyRaw["open"] === true,
    story: cleanId(whyRaw["story"]),
    requirement: cleanId(whyRaw["requirement"]),
    briefExpanded: whyRaw["briefExpanded"] === true,
  };

  const jamieRaw = r["jamie"] && typeof r["jamie"] === "object" ? (r["jamie"] as Record<string, unknown>) : {};
  const jamie: SavedJamiePanel = {
    open: jamieRaw["open"] === true,
    thread: cleanId(jamieRaw["thread"]),
  };

  const trail: string[] = [];
  if (Array.isArray(r["trail"])) {
    for (const item of r["trail"].slice(-MAX_SAVED_TRAIL)) {
      const id = cleanId(item);
      if (id) trail.push(id);
    }
  }

  const overlayOrder: string[] = [];
  if (Array.isArray(r["overlayOrder"])) {
    const seen = new Set<string>();
    for (const item of r["overlayOrder"]) {
      if (typeof item === "string" && item.trim() && !seen.has(item)) {
        seen.add(item);
        overlayOrder.push(item);
      }
    }
  }

  const updatedAt = typeof r["updatedAt"] === "number" && Number.isFinite(r["updatedAt"]) ? r["updatedAt"] : 0;

  return {
    version: CANVAS_VIEW_STATE_VERSION,
    board,
    activeBrainstorm,
    cameras,
    picked,
    details: { tab, showArch },
    everything: r["everything"] === true,
    brainstormFilter: r["brainstormFilter"] === true,
    showCrossArcs: r["showCrossArcs"] === true,
    openOverflow: cleanId(r["openOverflow"]),
    openArtOverflow: cleanId(r["openArtOverflow"]),
    brainstormPreviewByAsk: cleanStringRecord(r["brainstormPreviewByAsk"]),
    whySheet,
    jamie,
    trail,
    overlayOrder,
    updatedAt,
  };
}

function validTabForRole(tab: DetailsTab, role: "goal" | "group" | "work" | undefined): DetailsTab {
  if (!role) return "overview";
  if (tab === "overview" || tab === "work") return tab;
  if (tab === "deps" && role === "work") return "deps";
  if (tab === "children" && role !== "work") return "children";
  return "overview";
}

function sanitizeOverlayOrder(saved: readonly string[], allowed: readonly string[]): string[] {
  const allowedSet = new Set(allowed);
  const kept = saved.filter((k) => allowedSet.has(k));
  const keptSet = new Set(kept);
  // Prepend any new overlay keys that weren't in the saved order so all keys stay present.
  const missing = allowed.filter((k) => !keptSet.has(k));
  return [...missing, ...kept];
}

export function resolveCanvasViewState(saved: CanvasViewState, live: LiveCanvasIndex): ResolvedCanvasViewState {
  const boardValid = saved.board === HOME_BOARD || live.goalIds.has(saved.board);
  const board = boardValid ? saved.board : HOME_BOARD;
  const onGoal = board !== HOME_BOARD;

  const activeBrainstorm = onGoal && saved.activeBrainstorm && live.askIds.has(saved.activeBrainstorm) ? saved.activeBrainstorm : null;
  const inBrainstorm = activeBrainstorm !== null;

  let picked: string | null = null;
  if (saved.picked) {
    if (inBrainstorm) {
      if (live.askIds.has(saved.picked) || live.choiceIds.has(saved.picked)) {
        picked = saved.picked;
      }
    } else if (boardValid && live.cardRoles.has(saved.picked)) {
      picked = saved.picked;
    }
  }

  const pickedRole = picked && !inBrainstorm ? live.cardRoles.get(picked) : undefined;
  const details: SavedDetailsState = {
    tab: validTabForRole(saved.details.tab, pickedRole),
    showArch: !!pickedRole && saved.details.showArch,
  };

  const goalStories = onGoal ? new Set(live.storiesByGoal[board] ?? []) : new Set<string>();
  const whyOpen = onGoal && !inBrainstorm && saved.whySheet.open;
  let story: string | null = saved.whySheet.story && goalStories.has(saved.whySheet.story) ? saved.whySheet.story : null;
  let requirement: string | null = null;
  if (saved.whySheet.requirement && live.requirementToStory.has(saved.whySheet.requirement)) {
    const reqStory = live.requirementToStory.get(saved.whySheet.requirement) ?? null;
    if (reqStory && goalStories.has(reqStory)) {
      requirement = saved.whySheet.requirement;
      if (!story) story = reqStory;
    }
  }
  const whySheet: SavedWhySheet = {
    open: whyOpen,
    story: whyOpen ? story : null,
    requirement: whyOpen ? requirement : null,
    briefExpanded: whyOpen && saved.whySheet.briefExpanded,
  };

  // Keep Why sheet and Jamie dock mutually exclusive, matching the canvas UI invariant.
  const jamie: SavedJamiePanel = {
    open: whySheet.open ? false : saved.jamie.open,
    thread: saved.jamie.thread,
  };

  const openOverflow = onGoal && !inBrainstorm && saved.openOverflow && live.cardRoles.has(saved.openOverflow) ? saved.openOverflow : null;
  const openArtOverflow = onGoal && !inBrainstorm && saved.openArtOverflow && live.cardRoles.has(saved.openArtOverflow) ? saved.openArtOverflow : null;

  const brainstormPreviewByAsk: Record<string, string> = {};
  if (inBrainstorm) {
    for (const [askId, optId] of Object.entries(saved.brainstormPreviewByAsk)) {
      if (live.askIds.has(askId) && live.choiceIds.has(optId)) {
        brainstormPreviewByAsk[askId] = optId;
      }
    }
  }

  const trail = saved.trail.filter((id) => live.cardRoles.has(id) || live.askIds.has(id)).slice(-MAX_SAVED_TRAIL);
  const overlayOrder = sanitizeOverlayOrder(saved.overlayOrder, live.overlayKeys);

  const key = cameraKey(board, activeBrainstorm);
  const camera = saved.cameras[key] ?? null;
  const savedMapCamera = inBrainstorm ? (saved.cameras[cameraKey(board, null)] ?? null) : null;

  return {
    board,
    activeBrainstorm,
    camera,
    savedMapCamera,
    cameras: { ...saved.cameras },
    picked,
    details,
    everything: saved.everything,
    brainstormFilter: onGoal && !inBrainstorm ? saved.brainstormFilter : false,
    showCrossArcs: saved.showCrossArcs,
    openOverflow,
    openArtOverflow,
    brainstormPreviewByAsk,
    whySheet,
    jamie,
    trail,
    overlayOrder,
  };
}

function sameCamera(a: SavedCamera | undefined, b: SavedCamera | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function sameRecord(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sameCanvasViewState(a: CanvasViewState | null, b: CanvasViewState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.version !== b.version ||
    a.board !== b.board ||
    a.activeBrainstorm !== b.activeBrainstorm ||
    a.picked !== b.picked ||
    a.details.tab !== b.details.tab ||
    a.details.showArch !== b.details.showArch ||
    a.everything !== b.everything ||
    a.brainstormFilter !== b.brainstormFilter ||
    a.showCrossArcs !== b.showCrossArcs ||
    a.openOverflow !== b.openOverflow ||
    a.openArtOverflow !== b.openArtOverflow ||
    a.whySheet.open !== b.whySheet.open ||
    a.whySheet.story !== b.whySheet.story ||
    a.whySheet.requirement !== b.whySheet.requirement ||
    a.whySheet.briefExpanded !== b.whySheet.briefExpanded ||
    a.jamie.open !== b.jamie.open ||
    a.jamie.thread !== b.jamie.thread
  ) {
    return false;
  }
  if (!sameStringArray(a.trail, b.trail)) return false;
  if (!sameStringArray(a.overlayOrder, b.overlayOrder)) return false;
  if (!sameRecord(a.brainstormPreviewByAsk, b.brainstormPreviewByAsk)) return false;
  const ack = Object.keys(a.cameras);
  const bck = Object.keys(b.cameras);
  if (ack.length !== bck.length) return false;
  for (const k of ack) {
    if (!sameCamera(a.cameras[k], b.cameras[k])) return false;
  }
  return true;
}

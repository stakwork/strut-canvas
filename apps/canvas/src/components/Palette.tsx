// Unified search-and-browse menu: opened by clicking "All initiatives ▾", pressing ⌘K / Ctrl+K / "/",
// or clicking Search in the schematic view.
// Empty query shows All initiatives, Products, Last 3 viewed, In progress, and Everything else.
// Typing filters live across Products, Subsystems, Initiatives, Milestones, Features, Questions, Stories, and Requirements.
import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { Brainstorms } from "../lib/brainstorm";
import type { ClaimsData } from "../lib/claims";
import type { Plan } from "../lib/plan";
import type { SchematicData } from "../lib/schematic";
import { KIND_WORD, search, type Hit } from "../lib/search";
import type { Why } from "../lib/why";

type BrowseEntry =
  | { kind: "home"; id: "__home__"; label: string; meta: string; active: boolean }
  | { kind: "company"; id: "__company__"; label: string; meta: string; active: boolean }
  | { kind: "product"; id: string; label: string; meta: string; active: boolean }
  | { kind: "goal"; id: string; label: string; meta: string; active: boolean }
  | { kind: "hit"; id: string; label: string; meta: string; hit: Hit; active: boolean };

interface MenuGroup {
  key: string;
  title?: string;
  testId?: string;
  entries: BrowseEntry[];
}

export function Palette({
  plan,
  why,
  b,
  schematic,
  claims,
  goal,
  activeProductId,
  activeCompany = false,
  recentGoals,
  close,
  onOpenHome,
  onOpenCompany,
  onOpenGoal,
  pick,
  zIndex,
  onFocusOverlay,
}: {
  plan: Plan;
  why?: Why | null;
  b?: Brainstorms | null;
  schematic?: SchematicData | null;
  claims?: ClaimsData | null;
  goal: string | null;
  activeProductId?: string | null;
  activeCompany?: boolean;
  recentGoals: string[];
  close: () => void;
  onOpenHome: () => void;
  onOpenCompany?: () => void;
  onOpenGoal: (goalId: string) => void;
  pick: (hit: Hit) => void;
  zIndex?: number;
  onFocusOverlay?: () => void;
}) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = q.trim();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const groups: MenuGroup[] = useMemo(() => {
    if (trimmed) {
      const found = search(trimmed, plan, why, b, 8, schematic, claims);
      return found.map((g) => ({
        key: g.kind,
        title: KIND_WORD[g.kind],
        entries: g.hits.map((h) => ({
          kind: "hit" as const,
          id: `${g.kind}:${h.id}`,
          label: h.text,
          meta: h.meta ?? (h.card && h.card !== h.id && plan.cards[h.card] ? plan.cards[h.card]!.title : ""),
          hit: h,
          active: false,
        })),
      }));
    }

    const out: MenuGroup[] = [
      {
        key: "home",
        entries: [
          {
            kind: "home",
            id: "__home__",
            label: "All initiatives",
            meta: String(plan.goals.length),
            active: !goal && !activeProductId && !activeCompany,
          },
        ],
      },
    ];

    if (schematic && schematic.products.length > 0) {
      const productEntries: BrowseEntry[] = [
        {
          kind: "company",
          id: "__company__",
          label: "Company schematic",
          meta: `${schematic.products.length} ${schematic.products.length === 1 ? "product" : "products"}`,
          active: activeCompany,
        },
        ...schematic.products.map((p) => ({
          kind: "product" as const,
          id: p.id,
          label: p.name,
          meta: `${p.subsystemIds.length} ${p.subsystemIds.length === 1 ? "subsystem" : "subsystems"}`,
          active: activeProductId === p.id,
        })),
      ];
      out.push({
        key: "products",
        title: "Products",
        testId: "ic-menu-products",
        entries: productEntries,
      });
    }

    if (recentGoals.length > 0) {
      out.push({
        key: "recent",
        title: "Last 3 viewed",
        testId: "ic-recent-initiatives",
        entries: recentGoals
          .filter((g) => Boolean(plan.cards[g]))
          .map((g) => ({
            kind: "goal" as const,
            id: `recent:${g}`,
            label: plan.cards[g]!.title,
            meta: String(plan.kids[g]?.length || ""),
            active: g === goal,
          })),
      });
    }

    for (const part of ["prog", "rest"] as const) {
      const list = plan.goals.filter(
        (g) => !plan.cards[g]!.pencil && (plan.cards[g]!.state === "prog") === (part === "prog"),
      );
      if (!list.length) continue;
      out.push({
        key: part,
        title: part === "prog" ? "In progress" : "Everything else",
        entries: list.map((g) => ({
          kind: "goal" as const,
          id: `${part}:${g}`,
          label: plan.cards[g]!.title,
          meta: String(plan.kids[g]?.length || ""),
          active: g === goal,
        })),
      });
    }

    return out;
  }, [trimmed, plan, why, b, schematic, claims, goal, activeProductId, activeCompany, recentGoals]);

  const flat = useMemo(() => groups.flatMap((g) => g.entries), [groups]);

  useEffect(() => {
    setActive(0);
  }, [trimmed]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const activate = (entry: BrowseEntry) => {
    if (entry.kind === "home") {
      onOpenHome();
      return;
    }
    if (entry.kind === "company") {
      onOpenCompany?.();
      return;
    }
    if (entry.kind === "product") {
      pick({ id: entry.id, kind: "product", text: entry.label, card: null, meta: entry.meta });
      return;
    }
    if (entry.kind === "goal") {
      const realId = entry.id.includes(":") ? entry.id.slice(entry.id.indexOf(":") + 1) : entry.id;
      onOpenGoal(realId);
      return;
    }
    pick(entry.hit);
  };

  let idxCounter = -1;
  return (
    <div
      className="sb-menu ic-boards-unified"
      data-testid="ic-boards-menu"
      data-palette
      style={zIndex !== undefined ? { zIndex } : undefined}
      onPointerDownCapture={onFocusOverlay}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="ic-boards-search-wrap">
        <Search size={14} className="ic-boards-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          autoFocus
          className="ic-palette-input ic-boards-search"
          data-testid="ic-boards-search-input"
          value={q}
          placeholder="Search products, subsystems, initiatives…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(Math.max(0, flat.length - 1), a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && flat[active]) {
              e.preventDefault();
              activate(flat[active]!);
            } else if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
              e.preventDefault();
              close();
            }
          }}
        />
        <kbd className="ic-kbd" aria-hidden="true">⌘K</kbd>
      </div>
      <div ref={listRef} className="ic-boards-list">
        {groups.map((g) => (
          <div key={g.key} className="sb-group-list" data-testid={g.testId}>
            {g.title && <h4>{g.title}</h4>}
            {g.entries.map((entry) => {
              idxCounter += 1;
              const idx = idxCounter;
              const isSelected = idx === active || (!trimmed && entry.active);
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-index={idx}
                  data-hit={entry.kind === "hit" ? entry.hit.id : entry.id}
                  className={isSelected ? "ic-active" : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => activate(entry)}
                >
                  <span>{entry.label}</span>
                  <b>{entry.meta}</b>
                </button>
              );
            })}
          </div>
        ))}
        {!flat.length && <h4 className="ic-boards-empty">Nothing matches "{trimmed}".</h4>}
      </div>
      <small className="sb-hint">↑↓ move · ↵ open · esc close</small>
    </div>
  );
}

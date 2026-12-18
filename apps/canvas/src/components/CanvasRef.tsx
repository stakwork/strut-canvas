// Context and inline renderers for clickable references to Infinite Canvas items
// (initiatives, milestones, features, brainstorms/questions, options, stories,
// requirements, briefs, and architectures). Replaces raw ref_ids and canvas deep
// links with readable links that navigate directly to the item and open it.
import { createContext, Fragment, useContext, useMemo, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useHost } from "@strut/kit";
import { cn } from "@/lib/utils";
import {
  EMPTY_REFS,
  isRawUuid,
  linkifyMarkdownRefs,
  parseCanvasHref,
  tokenizeCanvasRefs,
  type CanvasRefIndex,
  type CanvasRefItem,
} from "../lib/refs";

export interface CanvasRefsApi {
  refs: CanvasRefIndex;
  openRef: (id: string) => void;
}

const NOOP = () => {};

export const CanvasRefsContext = createContext<CanvasRefsApi>({
  refs: EMPTY_REFS,
  openRef: NOOP,
});

export function useCanvasRefs(): CanvasRefsApi {
  return useContext(CanvasRefsContext);
}

/**
 * Clickable inline link to a canvas item.
 * When `insideButton` is true (e.g. inside a story/requirement `<button>`), renders a
 * keyboard-accessible `<span role="link">` to avoid invalid nested `<button>`/`<a>` markup.
 */
export function CanvasRefLink({
  item,
  label,
  insideButton,
}: {
  item: CanvasRefItem;
  label?: string;
  insideButton?: boolean;
}) {
  const { openRef } = useCanvasRefs();
  const display = label && !isRawUuid(label) ? label : item.title;
  const title = `Open ${item.kindLabel}: ${item.fullTitle}`;

  const onClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    openRef(item.targetId);
  };

  if (insideButton) {
    const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        openRef(item.targetId);
      }
    };
    return (
      <span
        role="link"
        tabIndex={0}
        className="sb-ref-link"
        title={title}
        data-testid="ic-ref-link"
        data-ref-id={item.id}
        data-ref-kind={item.kind}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        {display}
      </span>
    );
  }

  return (
    <a
      href={`#canvas-ref:${encodeURIComponent(item.id)}`}
      className="sb-ref-link"
      title={title}
      data-testid="ic-ref-link"
      data-ref-id={item.id}
      data-ref-kind={item.kind}
      onClick={onClick}
    >
      {display}
    </a>
  );
}

/**
 * Renders plain text with any known canvas ref_ids replaced by clickable CanvasRefLinks.
 * Unknown UUIDs and normal text pass through untouched.
 */
export function LinkedText({ text, insideButton }: { text: string; insideButton?: boolean }) {
  const { refs } = useCanvasRefs();
  const tokens = useMemo(() => tokenizeCanvasRefs(text, refs), [text, refs]);
  if (tokens.length === 0) return null;
  if (tokens.length === 1 && tokens[0]!.type === "text") return <>{tokens[0]!.text}</>;
  return (
    <>
      {tokens.map((t, i) =>
        t.type === "text" ? (
          <Fragment key={i}>{t.text}</Fragment>
        ) : (
          <CanvasRefLink key={`${t.item.id}-${i}`} item={t.item} label={t.label} insideButton={insideButton} />
        ),
      )}
    </>
  );
}

// Same prose styling as strut/jamie's Markdown, plus canvas-ref link interception.
const PROSE =
  "leading-relaxed break-words [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground " +
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-[0.9em] [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 " +
  "[&_h1]:mt-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:font-medium " +
  "[&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-0.5 [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 " +
  "[&_table]:my-2 [&_table]:w-full [&_table]:text-xs [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_hr]:my-3";

function plainTextOf(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children)) return children.map(plainTextOf).join("");
  return "";
}

/**
 * Markdown renderer for Jamie chat bubbles and job summaries inside Infinite Canvas:
 * turns raw canvas ref_ids and canvas deep-link URLs into clickable in-app links that
 * navigate directly to the item and open it; all other links open via host.openLink.
 */
export function CanvasMarkdown({ text, className }: { text: string; className?: string }) {
  const host = useHost();
  const { refs, openRef } = useCanvasRefs();
  const linked = useMemo(() => linkifyMarkdownRefs(text, refs), [text, refs]);

  const components = useMemo(
    (): Components => ({
      a: ({ node: _n, children, href, ...rest }) => {
        const target = parseCanvasHref(href, refs);
        if (target) {
          const childText = plainTextOf(children).trim();
          const showTitle = !childText || isRawUuid(childText) || childText === href;
          return (
            <a
              {...rest}
              href={`#canvas-ref:${encodeURIComponent(target.id)}`}
              className="sb-ref-link"
              title={`Open ${target.kindLabel}: ${target.fullTitle}`}
              data-testid="ic-ref-link"
              data-ref-id={target.id}
              data-ref-kind={target.kind}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openRef(target.targetId);
              }}
            >
              {showTitle ? target.title : children}
            </a>
          );
        }
        return (
          <a
            {...rest}
            href={href}
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              if (href) void host.openLink(href);
            }}
          >
            {children}
          </a>
        );
      },
    }),
    [host, refs, openRef],
  );

  return (
    <div className={cn(PROSE, "text-sm", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {linked}
      </ReactMarkdown>
    </div>
  );
}

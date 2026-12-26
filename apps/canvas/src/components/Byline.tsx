// Who wrote a card, by name: a person's name and initial, or Jamie.
// The id → login directory is built once from what the canvas has read (lib/author.ts).
import { createContext, useContext, useState, type KeyboardEvent, type MouseEvent } from "react";
import { useHost } from "@strut/kit";
import { authorName, avatarOf, displayActor, sourceWords, type Author, type Source } from "../lib/author";

export const AuthorDirectory = createContext<Record<string, string>>({});

export function Byline({ author, prefix = "by ", className }: { author: Author; prefix?: string; className?: string }) {
  const dir = useContext(AuthorDirectory);
  const name = authorName(author, dir);
  const src = avatarOf(author, dir);
  const asked = author.source?.asked ? displayActor(author.source.asked, dir) : null;
  const [broken, setBroken] = useState(false);
  if (!name) return null;
  return (
    <span className={`ic-by${className ? ` ${className}` : ""}`}>
      <span className="ic-by-main" title={name}>
        {prefix}
        {author.kind === "person" && src && !broken ? (
          <img className="ic-avatar" src={src} alt="" width={14} height={14} onError={() => setBroken(true)} />
        ) : (
          <i className={`ic-avatar ic-avatar-${author.kind}`}>{name.charAt(0).toUpperCase()}</i>
        )}
        <span className="ic-by-name">{name}</span>
      </span>
      {author.source && <SourceLink source={author.source} agent={author.kind === "agent"} />}
      {asked && asked !== name && <span className="ic-asked"> · asked by {asked}</span>}
    </span>
  );
}

/** "· from a call": where Jamie added the card from, opening the job (the call, the chat's job) that wrote it. Inside a
 *  card's own button, so a span that acts as a link and keeps the click to itself. */
export function SourceLink({ source, agent = true }: { source: Source; agent?: boolean }) {
  const host = useHost();
  const words = sourceWords(source.kind);
  const open = (e: MouseEvent | KeyboardEvent) => {
    e.stopPropagation();
    e.preventDefault();
    host.openLink(`/jobs/${encodeURIComponent(source.job)}`);
  };
  return (
    <span
      role="link"
      tabIndex={0}
      className="ic-source"
      data-source={source.kind}
      title={`Added by Jamie ${words}: open it`}
      onClick={open}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && open(e)}
    >
      {agent ? ` · ${words}` : ` · added by Jamie ${words}`}
    </span>
  );
}

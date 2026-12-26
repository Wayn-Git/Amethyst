"use client";

import { Button as HouseButton } from '../ui/bento/index.jsx'
import { type ReactNode, useMemo } from "react";
import { BlurredText } from "../arc/streaming-text/blurred-text";
import { cn } from "@/lib/utils.js";
import "./message.css";

export interface StreamingResponseProps {
  /** Text content to stream or display */
  text?: string;
  /** Direct children if composing rich AST or markdown */
  children?: ReactNode;
  /** Run state: "streaming" | "complete" */
  status?: "streaming" | "complete";
  /** Whether the turn is actively streaming new tokens */
  live?: boolean;
  /** Cited sources to display */
  sources?: Array<{
    name?: string;
    domain: string;
    url?: string;
    href?: string;
  }>;
  /** Follow up prompt suggestions */
  followUps?: string[];
  /** Callback when a follow-up chip is clicked */
  onFollowUp?: (prompt: string) => void;
  /** Additional styling */
  className?: string;
  /** Hide built-in follow ups or actions */
  showActions?: boolean;
}

export function StreamingResponse({
  text = "",
  children,
  status = "complete",
  live = false,
  sources = [],
  followUps = [],
  onFollowUp,
  className,
  showActions = true,
}: StreamingResponseProps) {
  const isLive = live || status === "streaming";

  const cleanSources = useMemo(() => {
    return (sources || []).filter((s) => s && s.domain);
  }, [sources]);

  return (
    <div
      className={cn(
        "streaming-response flex flex-col gap-2 w-full text-[var(--text)]",
        className
      )}
      style={{
        fontFamily: "var(--font-sans, inherit)",
        lineHeight: "1.6",
      }}
    >
      {/* Primary content: Children or BlurredText / plaintext */}
      <div className="streaming-response-body leading-relaxed text-[16px]">
        {children ? (
          children
        ) : isLive ? (
          <>
            <BlurredText text={text} live={true} />
            <span className="stream-caret is-streaming" aria-hidden="true" />
          </>
        ) : (
          <div className="whitespace-pre-wrap">{text}</div>
        )}
      </div>

      {/* Cited sources pills if present (when consumer does not render its own footer) */}
      {showActions && cleanSources.length > 0 && !isLive && (
        <div className="streaming-response-sources flex flex-wrap items-center gap-1.5 pt-1">
          {cleanSources.map((source, i) => (
            <a
              key={source.url || source.href || i}
              href={source.url || source.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-5 items-center gap-1 px-1.5 rounded-[5px] text-[11px] font-mono
                bg-[var(--inset,var(--surface-2))] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-[var(--surface-3)]
                shadow-[0_0_0_1px_var(--hairline)] transition-colors duration-150"
              style={{ animation: "pop-in 250ms cubic-bezier(0.23,1,0.32,1) both" }}
            >
              <img
                src={`https://www.google.com/s2/favicons?domain=${source.domain}&sz=32`}
                alt=""
                className="source-avatar size-3 rounded-[3px] shrink-0"
                onError={(e) => {
                  (e.target as HTMLElement).style.display = "none";
                }}
              />
              <span className="truncate max-w-[140px]">{source.domain}</span>
            </a>
          ))}
        </div>
      )}

      {/* Follow-up suggestions */}
      {showActions && followUps.length > 0 && !isLive && (
        <div className="streaming-response-followups flex flex-col gap-1 pt-2 border-t border-[var(--hairline)] mt-1">
          <span className="text-[12px] font-medium text-[var(--text-dim)]">
            Follow-ups
          </span>
          <div className="flex flex-col">
            {followUps.map((prompt, i) => (
              <HouseButton
                key={prompt}
                type="button"
                onClick={() => onFollowUp?.(prompt)}
                className="flex items-center gap-2 px-2 py-1.5 rounded-[7px] border-b border-[var(--hairline)] last:border-b-0 text-[12.5px]
                  text-[var(--text)] hover:bg-[var(--hover-2,var(--surface-2))] transition-colors duration-100 text-left"
                style={{ animation: `fade-up 350ms cubic-bezier(0.23,1,0.32,1) ${i * 90}ms both` }}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--text-faint)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <path d="M9 10l-5 5 5 5" />
                  <path d="M20 4v7a4 4 0 0 1-4 4H4" />
                </svg>
                <span>{prompt}</span>
              </HouseButton>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default StreamingResponse;

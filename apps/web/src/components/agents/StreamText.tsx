"use client";

import { useEffect, useRef, useState } from "react";

const TAIL_CHARS = 10;
const CHAR_MS = 14;

export type StreamTextProps = {
  text: string;
  /** Live external text mode: skips internal timer and renders `text` as it arrives */
  live?: boolean;
  /** Show trailing blurred mask on newest characters */
  blurTail?: boolean;
  /** Show streaming caret while active */
  showCaret?: boolean;
  className?: string;
  onProgress?: () => void;
  onDone?: () => void;
};

function TimedStreamText({
  text,
  blurTail = true,
  showCaret = true,
  className = "",
  onProgress,
  onDone,
}: Omit<StreamTextProps, "live">) {
  const [cursor, setCursor] = useState(0);
  const doneRef = useRef(false);
  const onProgressRef = useRef(onProgress);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onProgressRef.current = onProgress;
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (cursor >= text.length) {
      if (!doneRef.current) {
        doneRef.current = true;
        onDoneRef.current?.();
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setCursor((c) => Math.min(text.length, c + 1));
      onProgressRef.current?.();
    }, CHAR_MS);
    return () => window.clearTimeout(timer);
  }, [cursor, text.length]);

  const shown = text.slice(0, cursor);
  const streaming = cursor < text.length;
  const splitAt = blurTail && streaming ? Math.max(0, shown.length - TAIL_CHARS) : shown.length;
  const head = shown.slice(0, splitAt);
  const tail = shown.slice(splitAt);

  return (
    <span className={className}>
      {head}
      {tail && <span className="stream-tail">{tail}</span>}
      {showCaret && (
        <span
          className={`stream-caret${streaming ? " is-streaming" : ""}`}
          aria-hidden="true"
        />
      )}
    </span>
  );
}

/**
 * Beautiful UI character-by-character StreamText with a soft masked blur tail
 * and solid-while-streaming caret. Supports both self-timed playback and live
 * external streaming.
 */
export function StreamText({
  text,
  live = false,
  blurTail = true,
  showCaret = true,
  className = "",
  onProgress,
  onDone,
}: StreamTextProps) {
  if (live) {
    const splitAt = blurTail ? Math.max(0, text.length - TAIL_CHARS) : text.length;
    const head = text.slice(0, splitAt);
    const tail = text.slice(splitAt);

    return (
      <span className={className}>
        {head}
        {tail && <span className="stream-tail">{tail}</span>}
        {showCaret && (
          <span className="stream-caret is-streaming" aria-hidden="true" />
        )}
      </span>
    );
  }

  return (
    <TimedStreamText
      key={text}
      text={text}
      blurTail={blurTail}
      showCaret={showCaret}
      className={className}
      onProgress={onProgress}
      onDone={onDone}
    />
  );
}

export default StreamText;

"use client";

import {
  type AnimationPlaybackControls,
  animate,
  type HTMLMotionProps,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from "react";
import { EASE_OUT, SPRING_MORPH } from "@/lib/ease";
import { cn } from "@/lib/utils.js";

const GROW = { duration: 0.3, ease: EASE_OUT } as const;
const SHRINK = { duration: 0.24, ease: EASE_OUT } as const;

export interface ClipResizeFrameProps extends Omit<HTMLMotionProps<"div">, "children" | "style"> {
  style?: CSSProperties;
  axis?: "x" | "y";
  edge?: "top" | "bottom";
  radius?: number;
  contentClassName?: string;
  children: ReactNode;
}

/**
 * A bordered card whose bottom (or top) edge glides smoothly when its content
 * grows or shrinks without animating layout height.
 */
export function ClipResizeFrame({
  axis = "y",
  edge = "bottom",
  radius = 16,
  className,
  contentClassName,
  style,
  children,
  ...props
}: ClipResizeFrameProps) {
  const reduce = useReducedMotion() ?? false;
  const horizontal = axis === "x";
  const fromTop = !horizontal && edge === "top";
  const surfaceRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const gap = useMotionValue(0);
  const clip = (value: number, round: number) =>
    horizontal
      ? `inset(0 ${value / 2}px 0 ${value / 2}px round ${round}px)`
      : fromTop
        ? `inset(${value}px 0 0 0 round ${round}px)`
        : `inset(0 0 ${value}px 0 round ${round}px)`;
  const frameClip = useTransform(gap, (value) =>
    Math.abs(value) > 0.5 ? clip(value, radius) : "none",
  );
  const surfaceClip = useTransform(gap, (value) =>
    Math.abs(value) > 0.5 ? clip(value, radius - 1) : "none",
  );

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    const content = contentRef.current;
    if (!surface || !content || typeof ResizeObserver === "undefined") return;

    const measure = () => (horizontal ? content.offsetWidth : content.offsetHeight);
    const side = horizontal ? "width" : "height";
    let last = measure();
    let held: number | null = null;
    let controls: AnimationPlaybackControls | undefined;

    const release = () => {
      held = null;
      surface.style[side] = "";
      gap.set(0);
    };

    const observer = new ResizeObserver(() => {
      const next = measure();
      if (next === last) return;
      const visible = (held ?? last) - gap.get();
      last = next;
      controls?.stop();

      if (reduce) {
        release();
        return;
      }

      const from = Math.max(next, visible);
      held = from > next ? from : null;
      surface.style[side] = held === null ? "" : `${held}px`;
      gap.set(from - visible);
      controls = animate(gap, from - next, {
        ...(horizontal ? SPRING_MORPH : next < visible ? SHRINK : GROW),
        onComplete: () => {
          if (held !== null) release();
        },
      });
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      controls?.stop();
    };
  }, [gap, reduce, horizontal]);

  return (
    <motion.div
      {...props}
      style={{ ...style, borderRadius: radius, clipPath: frameClip }}
      className={cn("bg-border p-px", horizontal && "w-fit", className)}
    >
      <motion.div
        ref={surfaceRef}
        style={{ borderRadius: radius - 1, clipPath: surfaceClip }}
        className={cn(
          "overflow-hidden bg-background",
          horizontal && "flex justify-center",
          fromTop && "flex flex-col justify-end",
        )}
      >
        <div ref={contentRef} className={cn(horizontal && "w-max shrink-0", contentClassName)}>
          {children}
        </div>
      </motion.div>
    </motion.div>
  );
}

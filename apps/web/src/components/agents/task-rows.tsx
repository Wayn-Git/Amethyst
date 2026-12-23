"use client";

import { useEffect, useState } from "react";
import { Button as HouseButton } from "../ui/bento/index.jsx";

function SpinnerRing({ active, children }: { active?: boolean; children?: React.ReactNode }) {
  const size = 24;
  const stroke = 2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        className="absolute inset-0"
        style={active ? { animation: "spin 1.1s linear infinite" } : undefined}
      >
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        {active && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--ink-3)"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${c * 0.28} ${c * 0.72}`}
          />
        )}
      </svg>
      <span className="relative text-[10.5px] font-semibold tabular-nums text-ink">{children}</span>
    </span>
  );
}

function Badge({ tone, children }: { tone: "red" | "green"; children: React.ReactNode }) {
  return (
    <span
      className={`flex size-5.5 shrink-0 items-center justify-center rounded-full text-white ${
        tone === "red" ? "bg-red" : "bg-green"
      }`}
      style={{ animation: "pop-in 300ms cubic-bezier(0.23,1,0.32,1) both" }}
    >
      {children}
    </span>
  );
}

const XIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round">
    <path d="M18 6L6 18M6 6l12 12" />
  </svg>
);

const CheckIcon = (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 6L9 17l-5-5" />
  </svg>
);

const RetryIcon = (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />
  </svg>
);

export type TaskDetail = { label: string; meta: string };

export type TaskRowStatus =
  | "done"
  | "completed"
  | "running"
  | "in-progress"
  | "in_progress"
  | "failed"
  | "error"
  | "pending"
  | "sequence";

export type TaskRow = {
  key: string;
  label: string;
  amount: string;
  status: TaskRowStatus;
  step?: number;
  details: TaskDetail[];
  renderDetail?: React.ReactNode;
};

export type TaskRowsLabels = {
  completed: string;
  failed: string;
};

const DEFAULT_LABELS: TaskRowsLabels = {
  completed: "Completed",
  failed: "Failed",
};

const TICKS = [600, 900, 2400, 1400, 2400, 600];

function useTick(intervals: number[], enabled: boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled || tick >= intervals.length - 1) return;
    const t = setTimeout(() => setTick((x) => x + 1), intervals[tick]);
    return () => clearTimeout(t);
  }, [tick, intervals, enabled]);
  return tick;
}

function normalizeStatus(status: TaskRowStatus, seqPhase: "pending" | "failed" | "done"): "done" | "running" | "failed" | "pending" {
  if (status === "sequence") return seqPhase;
  if (status === "done" || status === "completed") return "done";
  if (status === "running" || status === "in-progress" || status === "in_progress") return "running";
  if (status === "failed" || status === "error") return "failed";
  return "pending";
}

export default function TaskRows({
  variant = "Capsules",
  rows = [],
  labels,
  className,
  onToggleRow,
}: {
  variant?: "Capsules" | "List" | string;
  rows?: TaskRow[];
  labels?: Partial<TaskRowsLabels>;
  className?: string;
  onToggleRow?: (key: string, open: boolean) => void;
}) {
  const hasSequence = rows.some((r) => r.status === "sequence");
  const tick = useTick(TICKS, hasSequence);
  const [manualOpen, setManualOpen] = useState<Record<string, boolean>>({});
  const seqPhase: "pending" | "failed" | "done" = tick < 3 ? "pending" : tick === 3 ? "failed" : "done";
  const copy = { ...DEFAULT_LABELS, ...labels };

  if (!rows || rows.length === 0) return null;

  const list = variant === "List";

  return (
    <div
      className={`flex w-full max-w-110 flex-col ${
        list ? "gap-0 self-start overflow-hidden rounded-card bg-surface shadow-card" : "gap-2"
      }${className ? ` ${className}` : ""}`}
    >
      {rows.map((row, i) => {
        const resolved = normalizeStatus(row.status, seqPhase);
        const open = manualOpen[row.key] ?? (row.status === "sequence" && row.key === "index" && tick === 2);
        const hasDetails = (Array.isArray(row.details) && row.details.length > 0) || Boolean(row.renderDetail);

        const badge =
          resolved === "done" ? (
            <Badge tone="green">{CheckIcon}</Badge>
          ) : resolved === "failed" ? (
            <Badge tone="red">{XIcon}</Badge>
          ) : resolved === "running" ? (
            <SpinnerRing active>{row.step ?? i + 1}</SpinnerRing>
          ) : (
            <SpinnerRing>{row.step ?? i + 1}</SpinnerRing>
          );

        const pill =
          resolved === "done" ? (
            <span
              className="inline-flex h-5.5 items-center rounded-full bg-green-tint px-2 text-[11.5px] font-medium text-green"
              style={{ animation: "fade-in 200ms ease-out both" }}
            >
              {copy.completed}
            </span>
          ) : resolved === "failed" ? (
            <span
              className="inline-flex h-5.5 items-center gap-1.5 rounded-full bg-red-tint px-2 text-[11.5px] font-medium text-red"
              style={{ animation: "fade-in 200ms ease-out both" }}
            >
              {copy.failed}
              {row.status === "sequence" && (
                <span style={{ animation: "spin 1.2s linear infinite" }} className="flex">
                  {RetryIcon}
                </span>
              )}
            </span>
          ) : null;

        return (
          <div
            key={row.key}
            className={`self-stretch overflow-hidden transition-[border-radius,background-color] duration-300 hover:bg-inset ${
              list ? "border-b border-line last:border-0" : "bg-surface shadow-card"
            }`}
            style={{
              borderRadius: list ? 0 : open ? 14 : 22,
              animation: `fade-up 450ms cubic-bezier(0.23,1,0.32,1) ${i * 80}ms both`,
            }}
          >
            <HouseButton
              type="button"
              aria-expanded={open}
              disabled={!hasDetails}
              onClick={() => {
                if (!hasDetails) return;
                setManualOpen((current) => ({ ...current, [row.key]: !open }));
                onToggleRow?.(row.key, !open);
              }}
              className="flex h-11 w-full items-center gap-2.5 px-2.5 text-left disabled:cursor-default"
            >
              <span className="flex size-6 shrink-0 items-center justify-center">
                {badge}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                {row.label}
              </span>
              {row.amount ? (
                <span className="text-[12.5px] text-ink-2 tabular-nums">{row.amount}</span>
              ) : null}
              {pill}
              {hasDetails ? (
                <span
                  aria-hidden="true"
                  className="-ml-2 flex size-7 shrink-0 items-center justify-center rounded-full text-ink-3"
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="transition-transform duration-300"
                    style={{ transform: open ? "rotate(180deg)" : "rotate(0)" }}
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </span>
              ) : null}
            </HouseButton>

            {hasDetails ? (
              <div
                className="grid transition-[grid-template-rows,opacity] duration-300"
                style={{
                  gridTemplateRows: open ? "1fr" : "0fr",
                  opacity: open ? 1 : 0,
                  transitionTimingFunction: "cubic-bezier(0.23, 1, 0.32, 1)",
                }}
              >
                <div className="overflow-hidden">
                  <div className="mb-2.5 grid grid-cols-[24px_1fr] gap-2.5 px-2.5">
                    <span aria-hidden className="mx-auto h-full w-px bg-line" />
                    <div className="flex flex-col gap-1.5">
                      {row.details.map((d, j) => (
                        <div
                          key={`${d.label}-${j}`}
                          className="flex items-center justify-between gap-3"
                          style={
                            open
                              ? { animation: `fade-up 300ms cubic-bezier(0.23,1,0.32,1) ${120 + j * 100}ms both` }
                              : undefined
                          }
                        >
                          <span className="min-w-0 truncate text-[12px] text-ink-2">{d.label}</span>
                          <span className="shrink-0 font-mono text-[11.5px] text-ink-3 tabular-nums">
                            {d.meta}
                          </span>
                        </div>
                      ))}
                      {row.renderDetail ? (
                        <div className="mt-1 min-w-0 overflow-x-auto">{row.renderDetail}</div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

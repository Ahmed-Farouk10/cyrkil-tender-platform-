"use client";

import { useI18n } from "@/lib/i18n";
import { cx } from "./cx";

export interface SkeletonProps {
  lines?: number;
  /** Size of each line or block. */
  className?: string;
}

export function Skeleton({ lines = 1, className = "h-4 w-full" }: SkeletonProps) {
  const { t } = useI18n();
  return (
    <div role="status" className="space-y-2">
      <span className="sr-only">{t("common.loading")}</span>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} aria-hidden="true" className={cx("rounded-sm bg-border motion-safe:animate-pulse", className)} />
      ))}
    </div>
  );
}

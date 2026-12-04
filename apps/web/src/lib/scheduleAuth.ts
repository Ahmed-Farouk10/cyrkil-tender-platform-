import { cleanEnv, safeEqual } from "@/lib/authSession";

export const SCHEDULE_PATHS: readonly string[] = ["/api/internal/outbox-dispatch", "/api/internal/tender-refresh", "/api/internal/sanctions-refresh"];

/** Vercel Schedules path targets send `Authorization: Bearer $CRON_SECRET`; unset secret = deny. */
export function isScheduleRequest(authorization: string | null): boolean {
  const secret = cleanEnv(process.env.CRON_SECRET);
  return !!secret && safeEqual(authorization ?? "", `Bearer ${secret}`);
}

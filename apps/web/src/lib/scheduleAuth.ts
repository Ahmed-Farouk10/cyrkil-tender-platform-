import { cleanEnv, safeEqual } from "@/lib/authSession";

export const OUTBOX_DISPATCH_PATH = "/api/internal/outbox-dispatch";

/** Vercel Schedules path targets send `Authorization: Bearer $CRON_SECRET`; unset secret = deny. */
export function isScheduleRequest(authorization: string | null): boolean {
  const secret = cleanEnv(process.env.CRON_SECRET);
  return !!secret && safeEqual(authorization ?? "", `Bearer ${secret}`);
}

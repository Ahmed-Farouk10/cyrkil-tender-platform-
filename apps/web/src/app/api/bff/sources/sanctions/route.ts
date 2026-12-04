import { proxyCoreApiJson } from "@/lib/coreApi";

export const dynamic = "force-dynamic";

export async function GET() {
  return proxyCoreApiJson("/api/v1/sanctions/lists", { method: "GET" });
}

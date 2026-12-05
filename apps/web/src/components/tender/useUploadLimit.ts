import { useEffect, useState } from "react";
import { getUploadCapability } from "@/lib/bffClient";

const DIRECT_LIMIT_MB = 4;

/** The largest tender file this server takes, in megabytes: 50 when R2 is configured, otherwise 4. */
export function useUploadLimitMb(tenderId: string): number {
  const [limitMb, setLimitMb] = useState(DIRECT_LIMIT_MB);
  useEffect(() => {
    let live = true;
    getUploadCapability(tenderId)
      .then((capability) => {
        const bytes = capability.storage_max_bytes ?? capability.direct_max_bytes;
        if (live) setLimitMb(Math.round(bytes / (1024 * 1024)));
      })
      .catch(() => {
        // Keep the direct limit: the server enforces the real one on upload.
      });
    return () => {
      live = false;
    };
  }, [tenderId]);
  return limitMb;
}

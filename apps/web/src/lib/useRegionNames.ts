"use client";

import { useMemo, useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * Country names for a locale, built only in the browser. Node and the browser ship different ICU data (e.g. FK is
 * "Falkland Islands" on one and "Falkland Islands (Islas Malvinas)" on the other), so names made during server
 * rendering break hydration. The server and the first client render show the code; names follow at once.
 */
export function useRegionNames(locale: string): (code: string) => string {
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);
  return useMemo(() => {
    if (!inBrowser) return (code: string) => code;
    const names = new Intl.DisplayNames([locale], { type: "region" });
    return (code: string) => names.of(code) ?? code;
  }, [locale, inBrowser]);
}

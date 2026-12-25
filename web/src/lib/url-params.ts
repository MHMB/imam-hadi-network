"use client";

import { useSearchParams } from "next/navigation";

type ParamValue = string | number | null | undefined;

/**
 * List filters/sort/page kept in the URL so a filtered view survives reload
 * and can be shared. Empty values are dropped from the query string.
 * Pages using this must render inside <Suspense> (useSearchParams).
 */
export function useUrlParams() {
  const search = useSearchParams();

  const str = (key: string): string => search.get(key) ?? "";
  const num = (key: string): number | "" => {
    const v = search.get(key);
    return v === null || v === "" || Number.isNaN(Number(v)) ? "" : Number(v);
  };

  const set = (patch: Record<string, ParamValue>) => {
    // Read the live URL: a delayed search must not undo a filter set meanwhile.
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || v === "") next.delete(k);
      else next.set(k, String(v));
    }
    const qs = next.toString();
    // Next keeps useSearchParams in step with replaceState, without a navigation.
    window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
  };

  return { str, num, set };
}

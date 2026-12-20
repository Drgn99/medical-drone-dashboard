"use client";

import { useEffect } from "react";
import { useRefresh } from "@/lib/use-refresh";

/** Re-renders the server page every few seconds while the tab is visible (live drone status). */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const { refresh, pending } = useRefresh();

  useEffect(() => {
    // A new refresh replaces an unfinished one, so on a slow connection nothing would ever show.
    if (pending) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [refresh, pending, seconds]);

  return null;
}

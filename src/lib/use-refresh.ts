"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

const NUDGE_MS = 500;

/**
 * `router.refresh()` that always reaches the screen.
 *
 * With Next 16.2.6 / React 19.2.4 a refresh can stay suspended after its data has arrived,
 * and then the page shows nothing new until it is reloaded. Any normal state update makes
 * React try again, so this makes one every NUDGE_MS until the refresh is on screen.
 */
export function useRefresh() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [, setNudge] = useState(0);

  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => setNudge((n) => n + 1), NUDGE_MS);
    return () => clearInterval(id);
  }, [pending]);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);
  return { refresh, pending };
}

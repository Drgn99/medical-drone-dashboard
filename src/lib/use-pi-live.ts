"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { PI_LIVE_MS } from "@/lib/pi-live";

const CHECK_MS = 3_000;

/**
 * Follows a drone's heartbeat while the page is open, starting from the server's answer.
 * The Pi is live while `last_seen` keeps changing, so a wrong clock on this computer does
 * not matter. If it cannot be read, the Pi counts as offline after PI_LIVE_MS.
 */
export function usePiLive(droneId: string | null, lastSeen: string | null, initial: boolean) {
  const [live, setLive] = useState(initial);

  useEffect(() => {
    if (!droneId) return;
    const supabase = createClient();
    let seen = lastSeen ? Date.parse(lastSeen) : null;
    let beatAt = initial ? performance.now() : -Infinity;
    let stopped = false;

    const check = async () => {
      const { data } = await supabase
        .from("drones")
        .select("last_seen")
        .eq("id", droneId)
        .single();
      if (stopped) return;
      const latest = data?.last_seen ? Date.parse(data.last_seen) : null;
      if (latest !== null && latest !== seen) {
        seen = latest;
        beatAt = performance.now();
      }
      setLive(performance.now() - beatAt < PI_LIVE_MS);
    };

    const timer = setInterval(check, CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    // Only the values from when the page opened matter; after that the heartbeat is followed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [droneId]);

  return live;
}

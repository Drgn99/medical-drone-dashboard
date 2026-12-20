"use client";

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRefresh } from "@/lib/use-refresh";

export function OrderStatusSubscriber({
  orderId,
  initialStatus,
}: {
  orderId: string;
  initialStatus: string;
}) {
  const { refresh } = useRefresh();
  const statusRef = useRef(initialStatus);

  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`order-status-${orderId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "orders",
          filter: `id=eq.${orderId}`,
        },
        (payload) => {
          const newStatus = (payload.new as { status?: string }).status;
          if (newStatus && newStatus !== statusRef.current) {
            statusRef.current = newStatus;
            refresh();
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // orderId is stable for the lifetime of this page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

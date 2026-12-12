import { formatDistanceToNow } from "date-fns";
import type { Drone, DroneStatus } from "@/types/database";

// The Pi sends the flight controller's state every 2–3 s; older than this = not connected.
const LIVE_MS = 15_000;
// The Pi's heartbeat is every 3 s; an idle drone not heard from for this long is shown as offline.
const OFFLINE_MS = 60_000;

/** True when the flight controller values on the row are old (Pi or FC switched off). */
export function fcIsStale(drone: Pick<Drone, "fc_seen_at">, now: number) {
  return drone.fc_seen_at != null && now - new Date(drone.fc_seen_at).getTime() > LIVE_MS;
}

/** The status to show: an idle drone whose Pi has gone quiet is offline. */
export function shownStatus(
  drone: Pick<Drone, "status" | "last_seen">,
  now: number
): DroneStatus {
  const quiet =
    drone.last_seen != null && now - new Date(drone.last_seen).getTime() > OFFLINE_MS;
  return drone.status === "idle" && quiet ? "offline" : drone.status;
}

/** Battery bar; greyed with "last" when the value is no longer live. */
export function BatteryBar({ value, stale = false }: { value: number | null; stale?: boolean }) {
  if (value == null) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const color = stale ? "bg-slate-400" : value > 20 ? "bg-green-500" : "bg-red-500";
  return (
    <div className="flex items-center gap-2" title={stale ? "Last known value" : undefined}>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full ${color}`} style={{ width: `${value}%` }} />
      </div>
      <span className={`text-xs ${stale ? "text-muted-foreground" : ""}`}>
        {stale ? `last ${value}%` : `${value}%`}
      </span>
    </div>
  );
}

/** The Pi's last important message (pre-flight failure, mission step...). */
export function PiMessage({
  drone,
}: {
  drone: Pick<Drone, "pi_message" | "pi_message_level" | "pi_message_at">;
}) {
  if (!drone.pi_message) return null;
  const color =
    drone.pi_message_level === "error"
      ? "text-red-700"
      : drone.pi_message_level === "warn"
        ? "text-amber-700"
        : "text-foreground";
  return (
    <p className={`text-xs ${color}`}>
      <span className="font-medium">Pi: </span>
      {drone.pi_message}
      {drone.pi_message_at && (
        <span className="text-muted-foreground">
          {" "}
          · {formatDistanceToNow(new Date(drone.pi_message_at), { addSuffix: true })}
        </span>
      )}
    </p>
  );
}

const GPS_FIX: Record<number, string> = {
  2: "2D fix",
  3: "3D fix",
  4: "DGPS",
  5: "RTK float",
  6: "RTK fixed",
};

type FcDrone = Pick<
  Drone,
  | "battery_voltage"
  | "battery_current"
  | "gps_fix"
  | "gps_sats"
  | "flight_mode"
  | "armed"
  | "fc_seen_at"
  | "last_seen"
>;

/** Live battery, GPS and mode from the drone's flight controller, as reported by the Pi. */
export function FcStatus({ drone, now }: { drone: FcDrone; now: number }) {
  if (!drone.fc_seen_at) {
    return (
      <p className="text-xs text-muted-foreground">No flight controller data yet</p>
    );
  }

  const seen = new Date(drone.fc_seen_at);
  const live = !fcIsStale(drone, now);
  // The Pi reports the FC, so with the Pi off nothing is known about the FC.
  const piOnline =
    drone.last_seen != null && now - new Date(drone.last_seen).getTime() < LIVE_MS;
  const ago = formatDistanceToNow(seen, { addSuffix: true });
  const fix = drone.gps_fix ?? 0;
  const power = [
    drone.battery_voltage != null ? `${drone.battery_voltage.toFixed(1)} V` : null,
    drone.battery_current != null ? `${drone.battery_current.toFixed(1)} A` : null,
  ].filter(Boolean);

  return (
    <div className={`space-y-0.5 text-xs ${live ? "" : "opacity-60"}`}>
      <p className="flex items-center gap-1.5 font-medium">
        <span
          className={`inline-block size-2 rounded-full ${live ? "bg-green-500" : "bg-slate-400"}`}
        />
        {live
          ? "Flight controller live"
          : piOnline
            ? `Flight controller not connected · last data ${ago}`
            : `Raspberry Pi offline · last data ${ago}`}
      </p>
      <p className="text-muted-foreground">
        {power.length > 0 ? power.join(" · ") : "No battery voltage"}
      </p>
      <p className={fix >= 3 ? "text-muted-foreground" : "text-amber-700"}>
        GPS {GPS_FIX[fix] ?? "no fix"}
        {drone.gps_sats != null ? ` · ${drone.gps_sats} sats` : ""}
      </p>
      <p className="text-muted-foreground">
        {drone.flight_mode ?? "Mode unknown"}
        {drone.armed != null && (
          <>
            {" · "}
            <span className={drone.armed ? "font-semibold text-red-600" : ""}>
              {drone.armed ? "ARMED" : "Disarmed"}
            </span>
          </>
        )}
      </p>
    </div>
  );
}

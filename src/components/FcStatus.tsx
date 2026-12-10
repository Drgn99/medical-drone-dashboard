import { formatDistanceToNow } from "date-fns";
import type { Drone } from "@/types/database";

// The Pi sends the flight controller's state every 2–3 s; older than this = not connected.
const LIVE_MS = 15_000;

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
>;

/** Live battery, GPS and mode from the drone's flight controller, as reported by the Pi. */
export function FcStatus({ drone, now }: { drone: FcDrone; now: number }) {
  if (!drone.fc_seen_at) {
    return (
      <p className="text-xs text-muted-foreground">No flight controller data yet</p>
    );
  }

  const seen = new Date(drone.fc_seen_at);
  const live = now - seen.getTime() < LIVE_MS;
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
          : `Flight controller off · ${formatDistanceToNow(seen, { addSuffix: true })}`}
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

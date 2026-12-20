"use client";

import { useEffect, useRef, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { createClient } from "@/lib/supabase/client";
import type { Telemetry } from "@/types/database";

// Fix default Leaflet marker icons
// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const hospitalIcon = new L.Icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  className: "hue-rotate-[220deg]",
});

// ── Drone SVG icon ──────────────────────────────────────────────────────────

const DRONE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <!-- Arms -->
  <line x1="8" y1="8" x2="24" y2="24" stroke="#dc2626" stroke-width="1.5"/>
  <line x1="24" y1="8" x2="8" y2="24" stroke="#dc2626" stroke-width="1.5"/>
  <!-- Central body -->
  <rect x="13" y="13" width="6" height="6" rx="1" fill="#dc2626"/>
  <!-- Rotors -->
  <circle cx="8" cy="8" r="4" fill="#dc2626" opacity="0.3" stroke="#dc2626" stroke-width="1"/>
  <circle cx="24" cy="8" r="4" fill="#dc2626" opacity="0.3" stroke="#dc2626" stroke-width="1"/>
  <circle cx="8" cy="24" r="4" fill="#dc2626" opacity="0.3" stroke="#dc2626" stroke-width="1"/>
  <circle cx="24" cy="24" r="4" fill="#dc2626" opacity="0.3" stroke="#dc2626" stroke-width="1"/>
  <!-- Direction indicator (nose) -->
  <polygon points="16,4 14,10 18,10" fill="#dc2626"/>
</svg>`;

function makeDroneIcon(heading: number) {
  return L.divIcon({
    className: "",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    html: `<div style="transform:rotate(${heading}deg);width:32px;height:32px;">${DRONE_SVG}</div>`,
  });
}

// ── Types ───────────────────────────────────────────────────────────────────

interface TelemetryOverlay {
  speed_ms: number | null;
  alt: number;
  battery_pct: number;
  flight_mode: string | null;
  seenAt: number; // ms: when this position was sent (first load) or received (live)
}

interface Props {
  droneId: string;
  orderId?: string;
  hospitalLatLng: { lat: number; lng: number };
  dropoffLatLng: { lat: number; lng: number };
  hospitalName?: string;
  dropoffAddress?: string | null;
  fallbackStatus?: string;
  /** The flight is over and ended when the Pi disconnected, not with a landing it reported. */
  endedDisconnected?: boolean;
}

const TERMINAL_STATUSES = ["returned", "cancelled"];

// In these statuses the Pi sends a position every second, so silence means the link is lost.
const FLYING_STATUSES = ["in_flight", "returning"];
const SIGNAL_LOST_MS = 15_000;

function formatAge(ms: number) {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

// ── Inner map controller ────────────────────────────────────────────────────

function MapController({
  droneId,
  orderId,
  hospitalLatLng,
  dropoffLatLng,
  fallbackStatus,
  onOverlayChange,
  onConnectionChange,
}: {
  droneId: string;
  orderId?: string;
  hospitalLatLng: { lat: number; lng: number };
  dropoffLatLng: { lat: number; lng: number };
  fallbackStatus?: string;
  onOverlayChange: (o: TelemetryOverlay | null) => void;
  onConnectionChange: (connected: boolean) => void;
}) {
  const map = useMap();
  const droneMarkerRef = useRef<L.Marker | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);

  useEffect(() => {
    const isTerminal = TERMINAL_STATUSES.includes(fallbackStatus ?? "");
    const supabase = createClient();

    // Create polyline (initially empty)
    const polyline = L.polyline([], {
      color: "#dc2626",
      weight: 3,
      opacity: 0.7,
    }).addTo(map);
    polylineRef.current = polyline;

    // The flight's first position. A field test may start far from the hospital, so the
    // map frames launch point + drop-off, not the hospital, once the drone has a position.
    let launchMarker: L.CircleMarker | null = null;
    function showLaunch(row: Telemetry) {
      if (launchMarker) return;
      launchMarker = L.circleMarker([row.lat, row.lng], {
        radius: 6,
        color: "#dc2626",
        fillColor: "#ffffff",
        fillOpacity: 1,
      }).addTo(map);
      launchMarker.bindPopup("Launch point");
      map.fitBounds(
        L.latLngBounds([
          [row.lat, row.lng],
          [dropoffLatLng.lat, dropoffLatLng.lng],
        ]),
        // A very short flight would otherwise fill the map with bare ground: keep roads in view
        { padding: [48, 48], maxZoom: 19 }
      );
    }

    function updateDrone(row: Telemetry, seenAt: number) {
      const pos: L.LatLngExpression = [row.lat, row.lng];
      const heading = row.heading_deg ?? 0;

      if (droneMarkerRef.current) {
        droneMarkerRef.current.setLatLng(pos);
        droneMarkerRef.current.setIcon(makeDroneIcon(heading));
      } else {
        const marker = L.marker(pos, { icon: makeDroneIcon(heading) }).addTo(
          map
        );
        marker.bindPopup("Drone");
        droneMarkerRef.current = marker;
      }

      polyline.addLatLng(pos);

      onOverlayChange({
        speed_ms: row.speed_ms,
        alt: row.alt,
        battery_pct: row.battery_pct,
        flight_mode: row.flight_mode,
        seenAt,
      });
    }

    function fitHospitalAndDropoff() {
      if (launchMarker) return; // a live position arrived first
      map.fitBounds(
        L.latLngBounds([
          [hospitalLatLng.lat, hospitalLatLng.lng],
          [dropoffLatLng.lat, dropoffLatLng.lng],
        ]),
        { padding: [48, 48] }
      );
    }

    // Fetch initial telemetry
    const filterCol = orderId ? "order_id" : "drone_id";
    const filterVal = orderId ?? droneId;

    supabase
      .from("telemetry")
      .select("*")
      .eq(filterCol, filterVal)
      // Newest rows, so a long flight still opens on the drone's latest position
      .order("recorded_at", { ascending: false })
      .limit(1000)
      .then(({ data, error }) => {
        if (error) {
          console.error("telemetry fetch failed:", error);
        }
        if (data && data.length > 0) {
          const rows = (data as Telemetry[]).reverse();
          // Draw entire path
          const latlngs = rows.map(
            (r) => [r.lat, r.lng] as L.LatLngExpression
          );
          polyline.setLatLngs(latlngs);

          // Position drone at last known location
          const last = rows[rows.length - 1];
          updateDrone(last, new Date(last.recorded_at).getTime());
          showLaunch(rows[0]);
        } else {
          // No telemetry
          fitHospitalAndDropoff();
        }
      });

    // Subscribe to Realtime (skip for terminal orders)
    let channelRef: ReturnType<typeof supabase.channel> | null = null;

    if (!isTerminal) {
      const channel = supabase
        .channel("telemetry-" + droneId)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "telemetry",
            filter: `${filterCol}=eq.${filterVal}`,
          },
          (payload) => {
            const row = payload.new as Telemetry;
            showLaunch(row);
            updateDrone(row, Date.now());
          }
        )
        .subscribe((status) => {
          onConnectionChange(status === "SUBSCRIBED");
        });

      channelRef = channel;
    }

    return () => {
      // Cleanup
      if (channelRef) {
        supabase.removeChannel(channelRef);
      }
      if (droneMarkerRef.current) {
        droneMarkerRef.current.remove();
        droneMarkerRef.current = null;
      }
      launchMarker?.remove();
      polyline.remove();
      polylineRef.current = null;
    };
    // Run once on mount — all dependencies are stable identifiers/coordinates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

// ── Overlay component ───────────────────────────────────────────────────────

function batteryColor(pct: number): string {
  if (pct > 50) return "text-green-600";
  if (pct >= 20) return "text-amber-600";
  return "text-red-600";
}

function Overlay({
  data,
  connected,
  signalLost,
  endedDisconnected,
  fallbackStatus,
}: {
  data: TelemetryOverlay | null;
  connected: boolean;
  signalLost: boolean;
  endedDisconnected: boolean;
  fallbackStatus?: string;
}) {
  const isTerminal = TERMINAL_STATUSES.includes(fallbackStatus ?? "");

  return (
    <div className="absolute bottom-3 right-3 z-[1000] rounded-lg border border-slate-200 bg-white/95 px-3 py-2 shadow-md backdrop-blur-sm">
      {!connected && !isTerminal && (
        <p className="text-xs text-amber-600 mb-1">Reconnecting…</p>
      )}

      {isTerminal && !endedDisconnected ? (
        <p className="text-xs font-medium text-slate-600">Mission complete</p>
      ) : !data ? (
        <p className="text-xs text-muted-foreground">Waiting for telemetry…</p>
      ) : (
        <div
          className={`grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs ${signalLost ? "opacity-60" : ""}`}
        >
          {signalLost && (
            <span className="col-span-2 font-medium">Last known values</span>
          )}
          <span className="text-muted-foreground">Speed</span>
          <span className="font-medium text-right">
            {data.speed_ms != null ? `${data.speed_ms.toFixed(1)} m/s` : "—"}
          </span>
          <span className="text-muted-foreground">Alt</span>
          <span className="font-medium text-right">
            {Math.round(data.alt)} m
          </span>
          <span className="text-muted-foreground">Battery</span>
          <span
            className={`font-medium text-right ${batteryColor(data.battery_pct)}`}
          >
            {data.battery_pct}%
          </span>
          <span className="text-muted-foreground">Mode</span>
          <span className="font-mono font-medium text-right">
            {data.flight_mode ?? "—"}
          </span>
        </div>
      )}
    </div>
  );
}

// ── Main component ──────────────────────────────────────────────────────────

export default function LiveDroneMap({
  droneId,
  orderId,
  hospitalLatLng,
  dropoffLatLng,
  hospitalName,
  dropoffAddress,
  fallbackStatus,
  endedDisconnected = false,
}: Props) {
  const [overlay, setOverlay] = useState<TelemetryOverlay | null>(null);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(() => new Date().getTime());

  const flying = FLYING_STATUSES.includes(fallbackStatus ?? "");
  useEffect(() => {
    if (!flying) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [flying]);

  // While this browser itself is disconnected, silence says nothing about the drone.
  const silentMs = overlay ? now - overlay.seenAt : 0;
  const signalLost = flying && connected && silentMs > SIGNAL_LOST_MS;

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 h-[240px] sm:h-[320px] lg:h-[400px]">
      <MapContainer
        center={[hospitalLatLng.lat, hospitalLatLng.lng]}
        zoom={11}
        style={{ height: "100%", width: "100%" }}
        zoomControl={true}
        maxZoom={21}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxNativeZoom={19}
          maxZoom={21}
        />
        <Marker
          position={[hospitalLatLng.lat, hospitalLatLng.lng]}
          icon={hospitalIcon}
        >
          <Popup>{hospitalName ?? "Hospital"} (Origin)</Popup>
        </Marker>
        <Marker position={[dropoffLatLng.lat, dropoffLatLng.lng]}>
          <Popup>{dropoffAddress ?? "Delivery Location"}</Popup>
        </Marker>
        {/* Invisible polyline placeholder — actual polyline managed imperatively */}
        <Polyline positions={[]} />
        <MapController
          droneId={droneId}
          orderId={orderId}
          hospitalLatLng={hospitalLatLng}
          dropoffLatLng={dropoffLatLng}
          fallbackStatus={fallbackStatus}
          onOverlayChange={setOverlay}
          onConnectionChange={setConnected}
        />
      </MapContainer>

      {signalLost && (
        <div
          role="alert"
          className="absolute left-14 right-3 top-3 z-[1000] rounded-lg bg-red-600 px-3 py-2 text-sm text-white shadow-md"
        >
          <p className="font-semibold">Signal lost</p>
          <p className="text-xs">
            No data from the drone for {formatAge(silentMs)}. The map shows its last
            known position.
          </p>
        </div>
      )}

      {endedDisconnected && overlay && (
        <div className="absolute left-14 right-3 top-3 z-[1000] rounded-lg bg-red-600 px-3 py-2 text-sm text-white shadow-md">
          <p className="font-semibold">Signal lost</p>
          <p className="text-xs">
            The Raspberry Pi disconnected here. The map shows the drone&apos;s last known
            position.
          </p>
        </div>
      )}

      <Overlay
        data={overlay}
        connected={connected}
        signalLost={signalLost || endedDisconnected}
        endedDisconnected={endedDisconnected}
        fallbackStatus={fallbackStatus}
      />
    </div>
  );
}

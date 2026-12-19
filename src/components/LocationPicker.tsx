"use client";

import { useState, useEffect } from "react";
import { CircleMarker, MapContainer, TileLayer, Marker, Tooltip, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// Fix default Leaflet marker icons when bundled by webpack/turbopack
// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  iconRetinaUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  shadowUrl:
    "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

export interface LatLng {
  lat: number;
  lng: number;
}

/** Where the drone is now (or was last seen), shown so the drop-off can be picked relative to it. */
export interface DronePosition extends LatLng {
  name: string;
  live: boolean; // 3D GPS fix reported in the last few seconds
}

interface Props {
  onChange: (latlng: LatLng) => void;
  defaultCenter?: LatLng;
  drone?: DronePosition | null;
}

/** Same limit as the Pi's MAX_TRIP_M: the Pi refuses further drop-offs at pre-flight. */
const MAX_TRIP_M = Number(process.env.NEXT_PUBLIC_MAX_TRIP_M) || 2000;

function distanceM(a: LatLng, b: LatLng) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

function MapEventHandler({
  onMapClick,
  onMapReady,
}: {
  onMapClick: (latlng: LatLng) => void;
  onMapReady: (map: L.Map) => void;
}) {
  const map = useMapEvents({
    click(e) {
      onMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
    },
  });

  // Call onMapReady once when the map mounts. onMapReady is setState from the
  // parent — it's stable — so excluding it from deps is intentional.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { onMapReady(map); }, [map]);

  return null;
}

export default function LocationPicker({
  onChange,
  defaultCenter = { lat: 23.5859, lng: 58.4059 },
  drone = null,
}: Props) {
  const [marker, setMarker] = useState<LatLng | null>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Zoom in on the drone when it is first known, until a drop-off is picked.
  const droneKey = drone ? `${drone.lat},${drone.lng}` : "";
  useEffect(() => {
    if (map && drone && !marker) map.setView([drone.lat, drone.lng], 18);
    // only when the map, the drone's spot or the pick changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, droneKey]);

  function handleMapClick(latlng: LatLng) {
    setMarker(latlng);
    onChange(latlng);
  }

  async function handleSearch() {
    if (!searchQuery.trim() || !map) return;
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(searchQuery)}`
      );
      const results = await res.json();
      if (results.length > 0) {
        const lat = parseFloat(results[0].lat);
        const lng = parseFloat(results[0].lon);
        map.setView([lat, lng], 14);
      }
    } catch {
      // Silently fail — user can still click the map
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          type="text"
          placeholder="Search address…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleSearch();
            }
          }}
        />
        <Button type="button" variant="outline" onClick={handleSearch}>
          Search
        </Button>
      </div>

      <div
        className="overflow-hidden rounded-lg border border-input"
        style={{ height: 300 }}
      >
        <MapContainer
          center={[defaultCenter.lat, defaultCenter.lng]}
          zoom={11}
          style={{ height: "100%", width: "100%" }}
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <MapEventHandler onMapClick={handleMapClick} onMapReady={setMap} />
          {drone && (
            <CircleMarker
              center={[drone.lat, drone.lng]}
              radius={8}
              pathOptions={{
                color: drone.live ? "#16a34a" : "#64748b",
                fillColor: drone.live ? "#22c55e" : "#94a3b8",
                fillOpacity: 0.9,
              }}
            >
              <Tooltip permanent direction="top" offset={[0, -8]}>
                {drone.name}
                {drone.live ? "" : " (last known)"}
              </Tooltip>
            </CircleMarker>
          )}
          {marker && <Marker position={[marker.lat, marker.lng]} />}
        </MapContainer>
      </div>

      {drone && !drone.live && (
        <p className="text-xs text-amber-700">
          {drone.name} has no GPS fix right now: the grey dot is its last known
          position. Pick the drop-off outdoors once the Drones page shows a 3D fix.
        </p>
      )}
      {marker && drone?.live && distanceM(drone, marker) > MAX_TRIP_M && (
        <p className="text-xs font-medium text-red-700">
          Too far: {Math.round(distanceM(drone, marker))} m. The drone refuses drop-offs
          further than {MAX_TRIP_M} m and will not take off.
        </p>
      )}
      {marker ? (
        <p className="text-xs text-muted-foreground">
          Selected: {marker.lat.toFixed(6)}, {marker.lng.toFixed(6)}
          {drone && (
            <span className="font-medium text-foreground">
              {" "}
              · {Math.round(distanceM(drone, marker))} m from {drone.name}
            </span>
          )}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Click the map to select a dropoff location.
        </p>
      )}
    </div>
  );
}

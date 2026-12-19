/**
 * Demo: the Raspberry Pi burns out in the middle of a delivery flight.
 *
 * Simulated data only. The drone flies from A to B on the live map, the Pi
 * overheats, and then every update stops at once, as it would if the Pi died.
 *
 *   npm run demo:pi-failure                          new DEMO order, default A and B
 *   npm run demo:pi-failure -- --to 23.5870,58.4230  choose B (A with --from)
 *   npm run demo:pi-failure -- --fail-at 60          fail at 60% of the way (default 50)
 *   npm run demo:pi-failure -- --order <orderId>     use an existing pending order
 *   npm run demo:pi-failure -- --reset <orderId>     clean up: cancel order, drone idle
 *
 * The order never becomes "dispatched": that status makes a real Pi take off.
 */

import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

type Point = { lat: number; lng: number };

const SECONDS = 60; // length of the full A to B flight; the failure cuts it short
const CRUISE_ALT_M = 30;
const CLIMB_S = 8;
const WARNING_S = 8; // the Pi starts to overheat this long before it dies
const OPEN_PAGE_S = 15;
const PI_ONLINE_MS = 60_000;
const DEFAULT_B: Point = { lat: 23.587, lng: 58.423 };
const DEMO_TAG = "[DEMO]";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

function log(msg: string) {
  console.log(`[${new Date().toLocaleTimeString("en-GB", { hour12: false })}] ${msg}`);
}

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function parsePoint(text: string, flag: string): Point {
  const [lat, lng, ...rest] = text.split(",").map((v) => (v.trim() ? Number(v) : NaN));
  const valid = rest.length === 0 && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return valid ? { lat, lng } : die(`${flag} must look like 23.5870,58.4230`);
}

function distanceM(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

function headingDeg(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const dLng = (b.lng - a.lng) * rad;
  const y = Math.sin(dLng) * Math.cos(b.lat * rad);
  const x =
    Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
    Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  die("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
}
const supabase = createClient(url, key, { auth: { persistSession: false } });

async function update(table: "orders" | "drones", id: string, fields: Record<string, unknown>) {
  const { error } = await supabase.from(table).update(fields).eq("id", id);
  if (error) throw new Error(`${table} update failed: ${error.message}`);
}

async function loadOrder(id: string) {
  const { data, error } = await supabase
    .from("orders")
    .select("id, status, drone_id, hospital_id, dropoff_lat, dropoff_lng")
    .eq("id", id)
    .maybeSingle();
  if (error || !data) die(`Order not found: ${error?.message ?? id}`);
  return data;
}

async function loadHospital(id: string): Promise<Point> {
  const { data, error } = await supabase
    .from("hospitals")
    .select("latitude, longitude")
    .eq("id", id)
    .single();
  if (error || data?.latitude == null || data.longitude == null) {
    die(`Hospital has no coordinates: ${error?.message ?? id}`);
  }
  return { lat: data.latitude, lng: data.longitude };
}

/** A real Pi would overwrite the demo, and must not share a drone with it. */
function refuseIfPiOnline(lastSeen: string | null) {
  if (lastSeen && Date.now() - new Date(lastSeen).getTime() < PI_ONLINE_MS) {
    die(
      "This drone sent data less than a minute ago. Switch the real Raspberry Pi off " +
        "(or, if you just ran this demo, wait a minute) and try again."
    );
  }
}

async function reset(orderId: string) {
  const order = await loadOrder(orderId);
  if (!order.drone_id) die("Order has no drone assigned");
  const { data: drone, error } = await supabase
    .from("drones")
    .select("last_seen")
    .eq("id", order.drone_id)
    .single();
  if (error) die(`Drone not found: ${error.message}`);
  // The demo's own data also counts as recent, so only block when the Pi is still sending.
  await sleep(5000);
  const { data: later } = await supabase
    .from("drones")
    .select("last_seen")
    .eq("id", order.drone_id)
    .single();
  if (later?.last_seen !== drone.last_seen) {
    die("The drone is sending live data. Not resetting it; stop the demo or the Pi first.");
  }
  await cleanUp(orderId, order.drone_id, await loadHospital(order.hospital_id));
}

async function cleanUp(orderId: string, droneId: string, home: Point) {
  await update("orders", orderId, { status: "cancelled" });
  await update("drones", droneId, {
    status: "idle",
    current_lat: home.lat,
    current_lng: home.lng,
    current_alt: 0,
    speed_ms: 0,
    armed: false,
    flight_mode: "STABILIZE",
    pi_message: null,
    pi_message_level: null,
    pi_message_at: null,
  });
  log("Cleaned up: order cancelled, drone idle at the hospital.");
}

async function main() {
  const { values } = parseArgs({
    options: {
      order: { type: "string" },
      reset: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      "fail-at": { type: "string", default: "50" },
    },
  });

  if (values.reset) return reset(values.reset);

  const failAt = Number(values["fail-at"]);
  if (!(failAt >= 20 && failAt <= 90)) die("--fail-at must be between 20 and 90 (percent)");
  if (values.order && values.to) die("Use --to or --order, not both: the order has its own drop-off");

  // ── Order, drone, A and B ───────────────────────────────────────────────
  const existing = values.order ? await loadOrder(values.order) : null;
  if (existing && existing.status !== "pending") {
    die(`The order must be pending and not dispatched (it is ${existing.status})`);
  }
  if (existing && !existing.drone_id) die("Order has no drone assigned");

  const droneQuery = supabase.from("drones").select("id, name, hospital_id, status, last_seen");
  const { data: drones, error: droneError } = await (existing
    ? droneQuery.eq("id", existing.drone_id)
    : droneQuery.order("name").limit(1));
  const drone = drones?.[0];
  if (droneError || !drone) die(`No drone found: ${droneError?.message ?? "none registered"}`);
  if (drone.status !== "idle") die(`${drone.name} is ${drone.status}, not idle. Use --reset <orderId> first.`);
  refuseIfPiOnline(drone.last_seen);

  const home = await loadHospital(drone.hospital_id);
  const a = values.from ? parsePoint(values.from, "--from") : home;
  let b = values.to ? parsePoint(values.to, "--to") : DEFAULT_B;
  if (existing) {
    if (existing.dropoff_lat == null || existing.dropoff_lng == null) die("Order has no drop-off");
    b = { lat: existing.dropoff_lat, lng: existing.dropoff_lng };
  }
  const trip = distanceM(a, b);
  if (trip < 20) die("A and B are the same place");

  let orderId = existing?.id as string | undefined;
  if (!orderId) {
    const { data, error } = await supabase
      .from("orders")
      .insert({
        hospital_id: drone.hospital_id,
        drone_id: drone.id,
        patient_name: "DEMO - Pi failure",
        patient_email: "",
        payload_description: "Demo data, not a real delivery",
        payload_weight_grams: 25,
        dropoff_lat: b.lat,
        dropoff_lng: b.lng,
        dropoff_address: "Demo point B",
        status: "pending",
      })
      .select("id")
      .single();
    if (error) die(`Could not create the demo order: ${error.message}`);
    orderId = data.id as string;
  }
  const id = orderId;

  let stopping = false;
  process.on("SIGINT", () => {
    if (stopping) process.exit(1);
    stopping = true;
    log("Stopping…");
    // Let a tick that is already being written finish first.
    sleep(1500)
      .then(() => cleanUp(id, drone.id, home))
      .then(() => process.exit(0), (e) => die(String(e)));
  });

  log(`SIMULATED flight of ${drone.name}: ${Math.round(trip)} m from A to B`);
  log(`  A: ${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}`);
  log(`  B: ${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}`);
  log(`Open now:  /dashboard/orders/${id}`);
  log(`Patient:   /track/${id}`);
  log(`Take-off in ${OPEN_PAGE_S} s (Ctrl+C stops and cleans up)`);
  await sleep(OPEN_PAGE_S * 1000);
  if (stopping) return;

  // ── Flight until the Pi dies ────────────────────────────────────────────
  await update("orders", id, { status: "in_flight" });
  const heading = headingDeg(a, b);
  const speed = trip / SECONDS;
  const failTick = Math.round((SECONDS * failAt) / 100);

  for (let t = 0; t <= failTick; t++) {
    if (stopping) return;
    const tickStart = Date.now();
    const f = t / SECONDS;
    const lat = a.lat + (b.lat - a.lat) * f;
    const lng = a.lng + (b.lng - a.lng) * f;
    const alt = Math.round(Math.min(1, t / CLIMB_S) * CRUISE_ALT_M * 10) / 10;
    const battery = Math.round(92 - 20 * f);
    const left = failTick - t;

    const { error } = await supabase.from("telemetry").insert({
      drone_id: drone.id,
      order_id: id,
      lat,
      lng,
      alt,
      battery_pct: battery,
      speed_ms: speed,
      heading_deg: heading,
      flight_mode: "GUIDED",
      recorded_at: now(),
    });
    if (error) throw new Error(`telemetry insert failed: ${error.message}`);

    let message: { text: string; level: string } | null = null;
    if (t === 0) message = { text: "Flying to the drop-off", level: "info" };
    if (left === WARNING_S) message = { text: "Raspberry Pi is hot: 84°C", level: "warn" };
    if (left === 3) message = { text: "Raspberry Pi overheating: 97°C", level: "error" };

    await update("drones", drone.id, {
      status: "in_flight",
      last_seen: now(),
      fc_seen_at: now(),
      current_lat: lat,
      current_lng: lng,
      current_alt: alt,
      battery_pct: battery,
      battery_voltage: Math.round((24.7 - 1.5 * f) * 100) / 100,
      battery_current: 18.5,
      gps_fix: 3,
      gps_sats: 14,
      flight_mode: "GUIDED",
      armed: true,
      heading_deg: Math.round(heading),
      speed_ms: Math.round(speed * 10) / 10,
      ...(message && {
        pi_message: `${DEMO_TAG} ${message.text}`,
        pi_message_level: message.level,
        pi_message_at: now(),
      }),
    });

    if (message) log(`Pi: ${message.text}`);
    else if (t % 5 === 0) log(`${Math.round(f * 100)}% of the way, ${alt} m high, battery ${battery}%`);
    if (left > 0) await sleep(Math.max(0, 1000 - (Date.now() - tickStart)));
  }
  if (stopping) return;

  // ── Silence: nothing is written from here on ────────────────────────────
  log(`PI FAILED at ${failAt}% of the way, ${Math.round((trip * failAt) / 100)} m from A.`);
  log("Live tracking has stopped. The map stays on the last position; after 15 s the");
  log('Drones page shows "Raspberry Pi offline".');
  log("When you finish showing it, clean up with:");
  console.log(`\n  npm run demo:pi-failure -- --reset ${id}\n`);
  process.exit(0);
}

main().catch((err) => die(`Error: ${err instanceof Error ? err.message : err}`));

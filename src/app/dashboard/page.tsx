import { Suspense } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Plane, Package, Clock, Activity, Radio } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getHospitalContext } from "@/lib/hospital";
import { redirect } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DroneStatusBadge, OrderStatusBadge } from "@/components/StatusBadge";
import { RechargeDroneButton } from "@/components/RechargeDroneButton";
import { WeatherWidget } from "@/components/WeatherWidget";
import { FcStatus } from "@/components/FcStatus";
import type { Drone, Order } from "@/types/database";

function BatteryBar({ value }: { value: number | null }) {
  if (value == null) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const pct = value;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-200">
        <div
          className={pct > 20 ? "h-full bg-green-500" : "h-full bg-red-500"}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground">{pct}%</span>
    </div>
  );
}

export default async function DashboardPage() {
  const ctx = await getHospitalContext();
  if (!ctx) redirect("/login");

  const supabase = await createClient();
  const hospitalId = ctx.hospital.id;

  const now = new Date().getTime(); // render time, for "flight controller live"
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const [
    { count: availableDrones },
    { count: inFlightDrones },
    { count: pendingOrders },
    { count: todayOrders },
    { data: deliveredRows },
    { data: drones },
    { data: recentOrders },
    { data: activeOrders },
  ] = await Promise.all([
    // Available: NOT offline AND NOT maintenance
    supabase
      .from("drones")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospitalId)
      .not("status", "in", "(offline,maintenance)"),
    // In flight: in_flight, delivering, returning
    supabase
      .from("drones")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospitalId)
      .in("status", ["in_flight", "delivering", "returning"]),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospitalId)
      .eq("status", "pending"),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("hospital_id", hospitalId)
      .gte("created_at", today.toISOString()),
    // Avg delivery: orders with both dispatched_at and delivered_at in last 30 days
    supabase
      .from("orders")
      .select("dispatched_at, delivered_at")
      .eq("hospital_id", hospitalId)
      .not("dispatched_at", "is", null)
      .not("delivered_at", "is", null)
      .gte("dispatched_at", thirtyDaysAgo.toISOString()),
    supabase
      .from("drones")
      .select("*")
      .eq("hospital_id", hospitalId)
      .order("name"),
    supabase
      .from("orders")
      .select("id, patient_name, status, drone_id, created_at, drones(name)")
      .eq("hospital_id", hospitalId)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("orders")
      .select("id, drone_id")
      .eq("hospital_id", hospitalId)
      .in("status", ["dispatched", "in_flight"])
      .order("created_at", { ascending: false }),
  ]);

  // Map drone_id → active order id for "View live" links
  const droneActiveOrder = new Map<string, string>();
  if (activeOrders) {
    for (const o of activeOrders as { id: string; drone_id: string | null }[]) {
      if (o.drone_id && !droneActiveOrder.has(o.drone_id)) {
        droneActiveOrder.set(o.drone_id, o.id);
      }
    }
  }

  let avgDelivery = "—";
  if (deliveredRows && deliveredRows.length > 0) {
    const totalMs = deliveredRows.reduce(
      (sum: number, o: { dispatched_at: string; delivered_at: string }) => {
        return (
          sum +
          (new Date(o.delivered_at).getTime() -
            new Date(o.dispatched_at).getTime())
        );
      },
      0
    );
    avgDelivery = `${Math.round(totalMs / deliveredRows.length / 60000)} min`;
  }

  const stats = [
    {
      label: "Available Drones",
      value: availableDrones ?? 0,
      icon: Plane,
      color: "text-blue-600",
      sub: `${inFlightDrones ?? 0} in flight`,
    },
    {
      label: "Pending Orders",
      value: pendingOrders ?? 0,
      icon: Package,
      color: "text-amber-600",
      sub: null,
    },
    {
      label: "Orders Today",
      value: todayOrders ?? 0,
      icon: Activity,
      color: "text-green-600",
      sub: null,
    },
    {
      label: "Avg Delivery",
      value: avgDelivery,
      icon: Clock,
      color: "text-slate-600",
      sub: null,
    },
  ];

  return (
    <div className="p-6 space-y-8">
      {/* Stat cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {s.label}
              </CardTitle>
              <s.icon className={`size-4 ${s.color}`} />
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold">{s.value}</p>
              {s.sub && (
                <p className="text-xs text-slate-500">{s.sub}</p>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Weather widget */}
      {ctx.hospital.latitude != null && ctx.hospital.longitude != null && (
        <Suspense
          fallback={
            <Card>
              <CardContent className="flex items-center justify-center py-8">
                <p className="text-sm text-muted-foreground">Loading weather…</p>
              </CardContent>
            </Card>
          }
        >
          <WeatherWidget
            latitude={ctx.hospital.latitude}
            longitude={ctx.hospital.longitude}
          />
        </Suspense>
      )}

      {/* Fleet status */}
      <section>
        <h2 className="mb-4 text-base font-semibold">Fleet Status</h2>
        {drones && drones.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(drones as Drone[]).map((drone) => (
              <Card key={drone.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-medium">
                      {drone.name}
                    </CardTitle>
                    <DroneStatusBadge status={drone.status} />
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <BatteryBar value={drone.battery_pct} />
                  <FcStatus drone={drone} now={now} />
                  <p className="text-xs text-muted-foreground">
                    {drone.last_seen
                      ? `Last seen ${formatDistanceToNow(new Date(drone.last_seen), { addSuffix: true })}`
                      : "Never seen"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {droneActiveOrder.has(drone.id) && (
                      <Link
                        href={`/dashboard/orders/${droneActiveOrder.get(drone.id)}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                      >
                        <Radio className="size-3" />
                        View live
                      </Link>
                    )}
                    <RechargeDroneButton
                      droneId={drone.id}
                      droneName={drone.name}
                      droneStatus={drone.status}
                    />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No drones registered.</p>
        )}
      </section>

      {/* Recent orders */}
      <section>
        <h2 className="mb-4 text-base font-semibold">Recent Orders</h2>
        {recentOrders && recentOrders.length > 0 ? (
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>ID</TableHead>
                    <TableHead>Patient</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Drone</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(recentOrders as unknown as (Order & { drones: { name: string } | null })[]).map(
                    (order, i) => (
                      <TableRow
                        key={order.id}
                        className={i % 2 === 1 ? "bg-slate-50/50" : ""}
                      >
                        <TableCell>
                          <Link
                            href={`/dashboard/orders/${order.id}`}
                            className="font-mono text-xs text-blue-600 hover:underline"
                          >
                            {order.id.slice(-8).toUpperCase()}
                          </Link>
                        </TableCell>
                        <TableCell className="font-medium">
                          {order.patient_name}
                        </TableCell>
                        <TableCell>
                          <OrderStatusBadge status={order.status} />
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {order.drones?.name ?? "—"}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDistanceToNow(new Date(order.created_at), {
                            addSuffix: true,
                          })}
                        </TableCell>
                      </TableRow>
                    )
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">No orders yet.</p>
        )}
      </section>
    </div>
  );
}

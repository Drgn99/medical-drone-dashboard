"use client";

import { useEffect, useRef, useState } from "react";
import {
  Activity,
  FileText,
  Loader2,
  Power,
  RotateCcw,
  SquareTerminal,
  XCircle,
} from "lucide-react";
import {
  getDroneCommandStatus,
  sendPiTool,
  type PiToolType,
} from "@/lib/actions/drones";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const POLL_MS = 1000;
const TIMEOUT_MS = 20000;

const TOOLS: { type: PiToolType; label: string; icon: typeof FileText; confirm?: string }[] = [
  { type: "pi_status", label: "Status", icon: Activity },
  { type: "pi_logs", label: "Logs", icon: FileText },
  {
    type: "pi_restart_bridge",
    label: "Restart program",
    icon: RotateCcw,
    confirm: "Restart the drone program? Camera and status are off for about 10 s.",
  },
  {
    type: "pi_reboot",
    label: "Reboot Pi",
    icon: Power,
    confirm: "Reboot the Raspberry Pi? It is offline for 1–2 minutes.",
  },
];

type Phase =
  | { kind: "idle" }
  | { kind: "waiting"; label: string }
  | { kind: "done"; label: string; result: string }
  | { kind: "failed"; label: string; message: string };

export function PiToolsDialog({
  droneId,
  droneName,
}: {
  droneId: string;
  droneName: string;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [confirming, setConfirming] = useState<PiToolType | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped on every new request / close, so late replies from an older one are ignored.
  const runRef = useRef(0);

  function stopPolling() {
    runRef.current++;
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
  }

  useEffect(() => stopPolling, []);

  async function run(type: PiToolType, label: string) {
    stopPolling();
    setConfirming(null);
    const runId = runRef.current;
    setPhase({ kind: "waiting", label });

    const sent = await sendPiTool(droneId, type);
    if (runId !== runRef.current) return;
    if (!sent.success || !sent.commandId) {
      setPhase({ kind: "failed", label, message: sent.error ?? "Could not send the request." });
      return;
    }

    const commandId = sent.commandId;
    const startedAt = new Date().getTime();
    // One request at a time: server actions are queued.
    const poll = async () => {
      const { status, result } = await getDroneCommandStatus(commandId);
      if (runId !== runRef.current) return;
      if (status === "done") {
        setPhase({ kind: "done", label, result: result ?? "" });
      } else if (status === "failed") {
        setPhase({ kind: "failed", label, message: result ?? "The Pi reported an error." });
      } else if (new Date().getTime() - startedAt > TIMEOUT_MS) {
        setPhase({
          kind: "failed",
          label,
          message:
            "No reply from the Pi after 20 seconds. It may be off, without internet, or running an older bridge.py.",
        });
      } else {
        pollRef.current = setTimeout(poll, POLL_MS);
      }
    };
    pollRef.current = setTimeout(poll, POLL_MS);
  }

  const busy = phase.kind === "waiting";

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setPhase({ kind: "idle" });
          setConfirming(null);
          setOpen(true);
        }}
      >
        <SquareTerminal className="mr-1.5 size-3.5" />
        Pi tools
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) stopPolling();
          setOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Pi tools: {droneName}</DialogTitle>
            <DialogDescription>
              Fixed actions on the drone&apos;s Raspberry Pi, without SSH. Restart and
              reboot are refused while a mission is running.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap gap-2">
            {TOOLS.map(({ type, label, icon: Icon, confirm }) => (
              <Button
                key={type}
                size="sm"
                variant={confirm ? "outline" : "default"}
                disabled={busy}
                onClick={() => (confirm ? setConfirming(type) : run(type, label))}
              >
                <Icon className="mr-1.5 size-3.5" />
                {label}
              </Button>
            ))}
          </div>

          {confirming && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <span className="flex-1">
                {TOOLS.find((t) => t.type === confirming)?.confirm}
              </span>
              <Button
                size="sm"
                variant="destructive"
                onClick={() =>
                  run(confirming, TOOLS.find((t) => t.type === confirming)?.label ?? "")
                }
              >
                Yes
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
            </div>
          )}

          <div className="min-h-10 text-sm" aria-live="polite">
            {phase.kind === "waiting" && (
              <p className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {phase.label}: waiting for the Pi…
              </p>
            )}
            {phase.kind === "done" && (
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-950 p-3 font-mono text-xs text-slate-100">
                {phase.result || "(no output)"}
              </pre>
            )}
            {phase.kind === "failed" && (
              <p className="flex items-start gap-2 text-red-700">
                <XCircle className="mt-0.5 size-4 shrink-0" />
                <span className="whitespace-pre-wrap">
                  {phase.label}: {phase.message}
                </span>
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

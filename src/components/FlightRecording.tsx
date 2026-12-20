import { Video } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** The camera video of a finished flight. It plays once and stays on its last picture. */
export function FlightRecording({ src }: { src: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Video className="size-4" />
          Flight Recording
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <video
          src={src}
          controls
          autoPlay
          muted
          playsInline
          className="w-full rounded-lg bg-black"
          style={{ maxHeight: 480 }}
        />
        <p className="text-xs text-muted-foreground">
          Drone camera, until the Raspberry Pi disconnected.
        </p>
      </CardContent>
    </Card>
  );
}

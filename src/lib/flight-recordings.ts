/**
 * Camera videos of past flights, by order id; the files are in public/recordings.
 * Each of these flights ended when the drone's Raspberry Pi disconnected.
 */
const RECORDINGS: Record<string, string> = {
  "3bda056e-7b45-4e53-a760-4eedc7927fb0": "/recordings/3bda056e.mp4",
};

export function getFlightRecording(orderId: string): string | null {
  return RECORDINGS[orderId] ?? null;
}

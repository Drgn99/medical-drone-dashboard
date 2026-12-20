/** The Pi's heartbeat is every 3 s; older than this = not connected. */
export const PI_LIVE_MS = 15_000;

/** True while the drone's Raspberry Pi is sending its heartbeat. */
export function piIsLive(lastSeen: string | null | undefined, now: number) {
  return lastSeen != null && now - new Date(lastSeen).getTime() < PI_LIVE_MS;
}

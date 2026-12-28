import { afterAll, beforeEach, vi } from "vitest";
import type { Server } from "socket.io";
import { setIO } from "../src/lib/socket";
import { prisma } from "../src/lib/prisma";
import { resetDb } from "./helpers";

// Routes broadcast through getIO(); tests record the events instead of running a socket server.
export const emitted: { room: string; event: string; payload: unknown }[] = [];
export const disconnectedRooms: string[] = [];
setIO({
  to: (room: string) => ({ emit: (event: string, payload: unknown) => emitted.push({ room, event, payload }) }),
  in: (room: string) => ({ disconnectSockets: () => disconnectedRooms.push(room) }),
} as unknown as Server);

// Saturday, October 3, 2026, 8 AM in New York: a week before the DAY the tests book on. Only Date is
// faked, so timeouts and the database driver behave normally.
export const NOW = new Date("2026-10-03T12:00:00Z");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  emitted.length = 0;
  disconnectedRooms.length = 0;
  await resetDb();
});

afterAll(async () => {
  vi.useRealTimers();
  await prisma.$disconnect();
});

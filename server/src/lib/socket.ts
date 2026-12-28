import type http from "http";
import { Server } from "socket.io";
import { resolveSession } from "./session";

// index.ts creates the actual io instance (it needs the http server first); routes just need
// a way to reach it without a circular import back to index.ts.
let io: Server | null = null;

export function setIO(instance: Server) {
  io = instance;
}

const userRoom = (userId: string) => `user:${userId}`;

export function disconnectUser(userId: string) {
  getIO().in(userRoom(userId)).disconnectSockets(true);
}

export function getIO(): Server {
  if (!io) throw new Error("Socket.io has not been initialized yet");
  return io;
}

// Every broadcast carries guest names (and waitlist phone numbers), so a connection has to
// present the same JWT the REST API requires, checked the same way (lib/session.ts). That happens
// once, at handshake, so ending someone's session also has to call disconnectUser().
export function createSocketServer(httpServer: http.Server, clientOrigin: string): Server {
  const server = new Server(httpServer, { cors: { origin: clientOrigin } });

  server.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) {
      return next(new Error("Missing authentication token"));
    }
    try {
      const user = await resolveSession(token);
      if (!user) return next(new Error("Invalid session"));
      socket.data.user = user;
      // Lets disconnectUser() below reach every screen this person has open.
      await socket.join(userRoom(user.sub));
      next();
    } catch {
      next(new Error("Invalid or expired token"));
    }
  });

  return server;
}

import { io, type Socket } from "socket.io-client";

const SERVER_URL = import.meta.env.VITE_SERVER_URL;

let socket: Socket | null = null;

export function getSocket(token: string): Socket {
  if (socket) {
    socket.disconnect();
  }
  socket = io(SERVER_URL, { auth: { token }, autoConnect: true });
  socket.on("connect_error", (err) => console.error("SOCKET CONNECT ERROR:", err.message));
  return socket;
}

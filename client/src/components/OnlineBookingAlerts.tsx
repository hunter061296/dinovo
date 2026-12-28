import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getSocket } from "../lib/socket";
import { ModalCloseButton } from "./Modal";

interface OnlineBookingEvent {
  id: string;
  guestName: string;
  partySize: number;
  date: string; // YYYY-MM-DD, restaurant time
  time: string;
}

const MAX_SHOWN = 3;

// Guests book and cancel without staff doing anything, so tell every open screen, and refresh the
// book. Alerts stay until dismissed: a host may be away from the stand when one arrives.
export function OnlineBookingAlerts() {
  const queryClient = useQueryClient();
  const [alerts, setAlerts] = useState<{ key: string; text: string }[]>([]);

  useEffect(() => {
    const socket = getSocket();
    const handler = (verb: string) => (e: OnlineBookingEvent) => {
      queryClient.invalidateQueries({ queryKey: ["reservations"] });
      queryClient.invalidateQueries({ queryKey: ["guests"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      const day = new Date(`${e.date}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
      const alert = { key: `${verb}-${e.id}`, text: `${e.guestName} ${verb} online: ${day}, ${e.time}, party of ${e.partySize}` };
      setAlerts((old) => [alert, ...old.filter((a) => a.key !== alert.key)].slice(0, MAX_SHOWN));
    };
    const onBooked = handler("booked");
    const onCancelled = handler("cancelled");
    socket.on("reservation:booked-online", onBooked);
    socket.on("reservation:cancelled-online", onCancelled);
    return () => {
      socket.off("reservation:booked-online", onBooked);
      socket.off("reservation:cancelled-online", onCancelled);
    };
  }, [queryClient]);

  if (alerts.length === 0) return null;
  return (
    <div role="status" className="fixed bottom-4 right-4 z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
      {alerts.map((a) => (
        <div
          key={a.key}
          className="flex items-start justify-between gap-2 rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-900 shadow-lg dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
        >
          {a.text}
          <ModalCloseButton onClick={() => setAlerts((old) => old.filter((x) => x.key !== a.key))} />
        </div>
      ))}
    </div>
  );
}

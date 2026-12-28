import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Restaurant {
  id: string;
  name: string;
  timezone: string;
  phone: string | null;
  address: string | null;
  website: string | null;
  // How far ahead staff can book without being asked to confirm.
  maxAdvanceDays: number;
  // The guest booking page, at /book/<slug>.
  slug: string | null;
  onlineBooking: boolean;
  onlineMinNoticeMinutes: number;
  onlineMaxPartySize: number;
}

export interface Closure {
  id: string;
  date: string; // YYYY-MM-DD
  reason: string | null;
}

export function useRestaurant() {
  return useQuery<Restaurant>({
    queryKey: ["restaurant"],
    queryFn: () => api.get("/restaurant").then((res) => res.data),
    staleTime: 5 * 60_000,
  });
}

// Every zone the browser knows, always including the one already in use: browsers differ in which
// name they list for the same place, and a <select> can't show a value it has no option for.
export function timezoneOptions(current?: string): string[] {
  const zones = new Set(Intl.supportedValuesOf("timeZone"));
  if (current) zones.add(current);
  return [...zones].sort();
}

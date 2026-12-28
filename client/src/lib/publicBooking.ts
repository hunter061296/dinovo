// What a restaurant shows to guests. Every date and time is in the restaurant's own zone and already
// worded by the server, so a guest booking from another timezone still sees the right one.
export interface PublicRestaurant {
  name: string;
  phone: string | null;
  address: string | null;
  website: string | null;
}

export interface BookingPageInfo extends PublicRestaurant {
  maxPartySize: number;
  firstDate: string; // YYYY-MM-DD
  lastDate: string;
}

export interface BookingSlot {
  minutes: number;
  label: string;
}

export interface OnlineBooking {
  restaurant: PublicRestaurant;
  date: string;
  time: string;
  partySize: number;
  status: "BOOKED" | "SEATED" | "COMPLETED" | "NO_SHOW" | "CANCELLED";
  canCancel: boolean;
}

export function formatBookingDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export const partyLabel = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

export const bookingPageUrl = (slug: string) => `${window.location.origin}/book/${slug}`;

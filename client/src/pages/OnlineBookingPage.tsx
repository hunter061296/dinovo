import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../lib/api";
import { formatBookingDate, partyLabel, type OnlineBooking } from "../lib/publicBooking";
import { CopyButton } from "../components/CopyButton";
import { FormError } from "../components/FormField";
import { PublicPage } from "../components/PublicPage";

const HEADINGS: Record<OnlineBooking["status"], string> = {
  BOOKED: "Your booking",
  SEATED: "Enjoy your meal",
  COMPLETED: "Thanks for coming",
  NO_SHOW: "This booking was missed",
  CANCELLED: "This booking is cancelled",
};

// Where a guest lands after booking, and what their private link opens later.
export function OnlineBookingPage() {
  const { token } = useParams<{ token: string }>();
  const justBooked = (useLocation().state as { justBooked?: boolean } | null)?.justBooked === true;
  const { data: booking, error, isLoading, refetch } = useQuery<OnlineBooking>({
    queryKey: ["public", "booking", token],
    queryFn: () => api.get(`/public/bookings/${token}`).then((res) => res.data),
    retry: 1,
  });
  // Refetched either way: a refusal means the booking changed since this page loaded.
  const cancel = useMutation({ mutationFn: () => api.post(`/public/bookings/${token}/cancel`), onSettled: () => refetch() });

  if (!booking) {
    return (
      <PublicPage title="Your booking">
        {isLoading ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Loading...</p>
        ) : (
          <FormError message={apiErrorMessage(error, "We couldn't load your booking. Please try again.")} />
        )}
      </PublicPage>
    );
  }

  const isBooked = booking.status === "BOOKED";
  return (
    <PublicPage title={`Your booking at ${booking.restaurant.name}`} restaurant={booking.restaurant}>
      <div className="flex flex-col gap-4">
        <h2 role="status" className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {isBooked && justBooked ? "You're booked" : HEADINGS[booking.status]}
        </h2>
        <p className={`text-base text-gray-700 dark:text-gray-200 ${booking.status === "CANCELLED" ? "line-through opacity-60" : ""}`}>
          {partyLabel(booking.partySize)}, {formatBookingDate(booking.date)} at {booking.time}
        </p>
        <FormError message={apiErrorMessage(cancel.error, "Something went wrong. Please try again.")} />
        {isBooked && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Save this page's link: it's the only way to see or cancel your booking online.
            {booking.restaurant.phone && ` To change the time or party size, call ${booking.restaurant.phone}.`}
          </p>
        )}
        {booking.canCancel && (
          <div className="flex flex-wrap gap-2">
            <CopyButton text={window.location.href} label="Copy link" />
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => {
                if (confirm("Cancel this booking?")) cancel.mutate();
              }}
              className="rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-900/30"
            >
              {cancel.isPending ? "Cancelling..." : "Cancel booking"}
            </button>
          </div>
        )}
      </div>
    </PublicPage>
  );
}

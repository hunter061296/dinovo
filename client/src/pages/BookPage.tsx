import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { api, apiErrorMessage } from "../lib/api";
import { formatBookingDate, partyLabel, type BookingPageInfo, type BookingSlot } from "../lib/publicBooking";
import { FormError, FormField, INPUT_CLASS, PRIMARY_BUTTON_CLASS } from "../components/FormField";
import { PublicPage } from "../components/PublicPage";

export function BookPage() {
  const { slug } = useParams<{ slug: string }>();
  const { data: info, error, isLoading } = useQuery<BookingPageInfo>({
    queryKey: ["public", slug],
    queryFn: () => api.get(`/public/restaurants/${slug}`).then((res) => res.data),
    retry: 1,
  });

  if (info && slug) {
    return (
      <PublicPage title={`Book a table at ${info.name}`} restaurant={info}>
        <BookingForm slug={slug} info={info} />
      </PublicPage>
    );
  }
  return (
    <PublicPage title="Book a table">
      {isLoading ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">Loading...</p>
      ) : (
        <FormError message={apiErrorMessage(error, "We couldn't load this page. Please try again.")} />
      )}
    </PublicPage>
  );
}

function BookingForm({ slug, info }: { slug: string; info: BookingPageInfo }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [partySize, setPartySize] = useState(Math.min(2, info.maxPartySize));
  const [date, setDate] = useState(info.firstDate);
  const [slot, setSlot] = useState<BookingSlot | null>(null);
  const [form, setForm] = useState({ firstName: "", lastName: "", phone: "", email: "", note: "" });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const slotsKey = ["public", slug, "slots", date, partySize];
  const dateInRange = date >= info.firstDate && date <= info.lastDate;
  const {
    data: slots,
    isFetching,
    isError,
  } = useQuery<BookingSlot[]>({
    queryKey: slotsKey,
    queryFn: () => api.get(`/public/restaurants/${slug}/slots`, { params: { date, partySize } }).then((res) => res.data),
    enabled: dateInRange,
  });

  const book = useMutation({
    mutationFn: () =>
      api.post<{ manageToken: string }>(`/public/restaurants/${slug}/bookings`, { ...form, date, partySize, minutes: slot!.minutes }),
    onSuccess: (res) => navigate(`/booking/${res.data.manageToken}`, { state: { justBooked: true } }),
    onError: (err: { response?: { status?: number } }) => {
      // Someone else may have taken the time: go back to a fresh list, keeping what they typed.
      if (err.response?.status === 409) {
        setSlot(null);
        queryClient.invalidateQueries({ queryKey: slotsKey });
      }
    },
  });

  function choose(patch: { date?: string; partySize?: number }) {
    if (patch.date !== undefined) setDate(patch.date);
    if (patch.partySize !== undefined) setPartySize(patch.partySize);
    setSlot(null);
    book.reset();
  }

  const bookError = <FormError message={apiErrorMessage(book.error, "Something went wrong. Please try again.")} />;

  if (slot) {
    return (
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          book.mutate();
        }}
        className="flex flex-col gap-3"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {partyLabel(partySize)}, {formatBookingDate(date)} at {slot.label}
          </h2>
          <button
            type="button"
            onClick={() => setSlot(null)}
            className="shrink-0 text-sm font-medium text-accent-600 hover:underline dark:text-accent-400"
          >
            Change
          </button>
        </div>
        {bookError}
        <div className="grid grid-cols-2 gap-3">
          <FormField label="First name">
            <input required maxLength={100} autoComplete="given-name" value={form.firstName} onChange={(e) => set({ firstName: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          <FormField label="Last name">
            <input required maxLength={100} autoComplete="family-name" value={form.lastName} onChange={(e) => set({ lastName: e.target.value })} className={INPUT_CLASS} />
          </FormField>
        </div>
        <FormField label="Phone">
          <input type="tel" required maxLength={40} autoComplete="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField label="Email">
          <input type="email" required maxLength={200} autoComplete="email" value={form.email} onChange={(e) => set({ email: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField label="Anything we should know? (optional)">
          <textarea rows={2} maxLength={500} placeholder="Allergies, a birthday, a high chair..." value={form.note} onChange={(e) => set({ note: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Your details go to {info.name}, which uses them to manage your booking.
        </p>
        <button type="submit" disabled={book.isPending} className={`${PRIMARY_BUTTON_CLASS} py-2.5`}>
          {book.isPending ? "Booking..." : "Book table"}
        </button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">Book a table</h2>
      {bookError}
      <div className="grid grid-cols-2 gap-3">
        <FormField label="Party size">
          <select value={partySize} onChange={(e) => choose({ partySize: Number(e.target.value) })} className={INPUT_CLASS}>
            {Array.from({ length: info.maxPartySize }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {partyLabel(n)}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Date">
          <input type="date" required min={info.firstDate} max={info.lastDate} value={date} onChange={(e) => choose({ date: e.target.value })} className={INPUT_CLASS} />
        </FormField>
      </div>
      <div aria-live="polite">
        {!dateInRange ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Choose a date between {formatBookingDate(info.firstDate)} and {formatBookingDate(info.lastDate)}.
          </p>
        ) : isError ? (
          <FormError message="We couldn't load the available times. Please try again." />
        ) : !slots || isFetching ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">Checking available times...</p>
        ) : slots.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            No tables are available online for {partyLabel(partySize)} on {formatBookingDate(date)}. Try another day
            {info.phone ? `, or call ${info.phone}` : ""}.
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {slots.map((s) => (
              <button
                key={s.minutes}
                type="button"
                onClick={() => {
                  book.reset();
                  setSlot(s);
                }}
                className="rounded-md border border-gray-300 px-2 py-2.5 text-sm font-medium text-gray-700 hover:border-accent-500 hover:bg-accent-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-accent-900/30"
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {info.phone && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          For more than {info.maxPartySize} guests, please call {info.phone}.
        </p>
      )}
    </div>
  );
}

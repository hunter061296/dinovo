import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../lib/api";
import { timezoneOptions, useRestaurant, type Closure, type Restaurant } from "../lib/restaurant";
import { bookingPageUrl } from "../lib/publicBooking";
import { CopyButton } from "../components/CopyButton";
import { FormError, FormField, INPUT_CLASS, PRIMARY_BUTTON_CLASS } from "../components/FormField";

const CARD = "rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";

export function RestaurantSettingsPage() {
  const { data: restaurant, isError } = useRestaurant();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Settings</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Your restaurant's details and when it takes bookings. Opening hours are set under{" "}
          <Link to="/shifts" className="text-accent-600 hover:underline">
            Shifts &amp; Pacing
          </Link>
          .
        </p>
      </div>
      {isError && <FormError message="Failed to load your restaurant's settings." />}
      {restaurant && (
        <>
          <DetailsForm key={restaurant.id} restaurant={restaurant} />
          <OnlineBookingForm key={`online-${restaurant.id}`} restaurant={restaurant} />
          <Closures />
        </>
      )}
    </div>
  );
}

function DetailsForm({ restaurant }: { restaurant: Restaurant }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: restaurant.name,
    phone: restaurant.phone ?? "",
    address: restaurant.address ?? "",
    website: restaurant.website ?? "",
    timezone: restaurant.timezone,
    maxAdvanceDays: String(restaurant.maxAdvanceDays),
  });
  const set = (patch: Partial<typeof form>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };

  const save = useMutation({
    mutationFn: () => api.patch<Restaurant>("/restaurant", { ...form, maxAdvanceDays: Number(form.maxAdvanceDays) }),
    onSuccess: (res) => {
      queryClient.setQueryData(["restaurant"], res.data);
      // A new timezone moves bookings between days, so anything already loaded may be out of date.
      queryClient.invalidateQueries();
    },
  });

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
      className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${CARD}`}
    >
      <h2 className="col-span-full text-sm font-semibold text-gray-700 dark:text-gray-300">Restaurant details</h2>
      {save.isError && (
        <div className="col-span-full">
          <FormError message={apiErrorMessage(save.error, "Failed to save settings")} />
        </div>
      )}
      <FormField label="Name">
        <input required maxLength={100} value={form.name} onChange={(e) => set({ name: e.target.value })} className={INPUT_CLASS} />
      </FormField>
      <FormField label="Phone">
        <input type="tel" maxLength={40} value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={INPUT_CLASS} />
      </FormField>
      <FormField label="Address" className="col-span-full">
        <input maxLength={300} value={form.address} onChange={(e) => set({ address: e.target.value })} className={INPUT_CLASS} />
      </FormField>
      <FormField label="Website" className="col-span-full">
        <input
          type="url"
          maxLength={300}
          placeholder="https://"
          value={form.website}
          onChange={(e) => set({ website: e.target.value })}
          className={INPUT_CLASS}
        />
      </FormField>
      <FormField label="Timezone">
        <select value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} className={INPUT_CLASS}>
          {timezoneOptions(restaurant.timezone).map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Take bookings up to (days ahead)" hint="Staff can still go past this. Guests online can't.">
        <input
          type="number"
          required
          min={1}
          max={730}
          value={form.maxAdvanceDays}
          onChange={(e) => set({ maxAdvanceDays: e.target.value })}
          className={INPUT_CLASS}
        />
      </FormField>
      {form.timezone !== restaurant.timezone && (
        <p className="col-span-full rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          Changing the timezone shifts the displayed time of every booking you already have. Check upcoming bookings afterwards.
        </p>
      )}
      <div className="col-span-full flex items-center gap-3">
        <button type="submit" disabled={save.isPending} className={PRIMARY_BUTTON_CLASS}>
          {save.isPending ? "Saving..." : "Save"}
        </button>
        {save.isSuccess && (
          <span role="status" className="text-sm text-green-700 dark:text-green-400">
            Saved
          </span>
        )}
      </div>
    </form>
  );
}

const NOTICE_OPTIONS = [
  { minutes: 0, label: "None" },
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 120, label: "2 hours" },
  { minutes: 240, label: "4 hours" },
  { minutes: 1440, label: "1 day" },
  { minutes: 2880, label: "2 days" },
];

const slugFrom = (name: string) =>
  name
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "");

function OnlineBookingForm({ restaurant }: { restaurant: Restaurant }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    onlineBooking: restaurant.onlineBooking,
    slug: restaurant.slug ?? slugFrom(restaurant.name),
    onlineMinNoticeMinutes: restaurant.onlineMinNoticeMinutes,
    onlineMaxPartySize: String(restaurant.onlineMaxPartySize),
  });
  const set = (patch: Partial<typeof form>) => {
    save.reset();
    setForm({ ...form, ...patch });
  };
  const save = useMutation({
    mutationFn: () => api.patch<Restaurant>("/restaurant", { ...form, onlineMaxPartySize: Number(form.onlineMaxPartySize) }),
    onSuccess: (res) => {
      queryClient.setQueryData(["restaurant"], res.data);
      setForm((f) => ({ ...f, slug: res.data.slug ?? f.slug }));
    },
  });
  // Without these a guest would only ever see "no tables available".
  const { data: tables } = useQuery<unknown[]>({ queryKey: ["tables"], queryFn: () => api.get("/tables").then((res) => res.data) });
  const { data: shifts } = useQuery<unknown[]>({ queryKey: ["shifts"], queryFn: () => api.get("/shifts").then((res) => res.data) });
  const missing = [tables?.length === 0 && "tables", shifts?.length === 0 && "shifts"].filter(Boolean).join(" and ");
  const liveUrl = restaurant.onlineBooking && restaurant.slug ? bookingPageUrl(restaurant.slug) : null;

  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
      className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${CARD}`}
    >
      <div className="col-span-full">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Online booking</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          A page where guests book a table themselves. They only see times when a table is free and your shift and pacing limits allow it.
        </p>
      </div>
      {save.isError && (
        <div className="col-span-full">
          <FormError message={apiErrorMessage(save.error, "Failed to save online booking")} />
        </div>
      )}
      <label className="col-span-full flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300">
        <input type="checkbox" checked={form.onlineBooking} onChange={(e) => set({ onlineBooking: e.target.checked })} className="h-4 w-4" />
        Let guests book online
      </label>
      {form.onlineBooking && missing && (
        <p className="col-span-full rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          Add your {missing} first. Until then, guests won't see any available times.
        </p>
      )}
      <FormField label="Page address" hint={bookingPageUrl(form.slug || "your-restaurant")} className="col-span-full">
        <input required maxLength={60} value={form.slug} onChange={(e) => set({ slug: e.target.value })} className={INPUT_CLASS} />
      </FormField>
      {restaurant.slug && form.slug !== restaurant.slug && (
        <p className="col-span-full rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          Links you've already shared to the old address will stop working.
        </p>
      )}
      <FormField label="Shortest notice">
        <select value={form.onlineMinNoticeMinutes} onChange={(e) => set({ onlineMinNoticeMinutes: Number(e.target.value) })} className={INPUT_CLASS}>
          {NOTICE_OPTIONS.map((o) => (
            <option key={o.minutes} value={o.minutes}>
              {o.label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Largest party">
        <input
          type="number"
          required
          min={1}
          max={50}
          value={form.onlineMaxPartySize}
          onChange={(e) => set({ onlineMaxPartySize: e.target.value })}
          className={INPUT_CLASS}
        />
      </FormField>
      <div className="col-span-full flex flex-wrap items-center gap-3">
        <button type="submit" disabled={save.isPending} className={PRIMARY_BUTTON_CLASS}>
          {save.isPending ? "Saving..." : "Save"}
        </button>
        {save.isSuccess && (
          <span role="status" className="text-sm text-green-700 dark:text-green-400">
            Saved
          </span>
        )}
        {liveUrl && (
          <>
            <CopyButton text={liveUrl} label="Copy page link" />
            <a href={liveUrl} target="_blank" rel="noreferrer" className="text-sm font-medium text-accent-600 hover:underline dark:text-accent-400">
              Open the page
            </a>
          </>
        )}
      </div>
    </form>
  );
}

// "YYYY-MM-DD" is a calendar day, so it's formatted without passing through a timezone.
function formatClosureDate(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "long", day: "numeric", year: "numeric" });
}

function Closures() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const { data: closures, isError } = useQuery<Closure[]>({
    queryKey: ["closures"],
    queryFn: () => api.get("/restaurant/closures").then((res) => res.data),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["closures"] });

  const add = useMutation({
    mutationFn: () => api.post("/restaurant/closures", { date, reason }),
    onSuccess: () => {
      setDate("");
      setReason("");
      return refresh();
    },
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/restaurant/closures/${id}`), onSettled: refresh });
  const error = add.error ?? remove.error;

  return (
    <section className={`flex flex-col gap-3 ${CARD}`}>
      <div>
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Closed days</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Holidays and private events. Bookings you already have on these days stay in the book.
        </p>
      </div>
      <FormError message={apiErrorMessage(error, "Failed to update closed days")} />
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          add.mutate();
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <FormField label="Date">
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT_CLASS} />
        </FormField>
        <FormField label="Reason (optional)" className="min-w-[180px] flex-1">
          <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className={INPUT_CLASS} />
        </FormField>
        <button type="submit" disabled={add.isPending} className={PRIMARY_BUTTON_CLASS}>
          Add
        </button>
      </form>
      {isError && <FormError message="Failed to load closed days." />}
      {closures?.length === 0 && <p className="text-sm text-gray-400 dark:text-gray-500">No upcoming closed days.</p>}
      {closures && closures.length > 0 && (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {closures.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="text-gray-900 dark:text-gray-100">
                {formatClosureDate(c.date)}
                {c.reason && <span className="text-gray-500 dark:text-gray-400"> · {c.reason}</span>}
              </span>
              <button
                type="button"
                onClick={() => remove.mutate(c.id)}
                disabled={remove.isPending}
                className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

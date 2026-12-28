import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "../lib/api";
import { timezoneOptions } from "../lib/restaurant";
import { FormError, FormField, INPUT_CLASS, PRIMARY_BUTTON_CLASS } from "../components/FormField";

interface RestaurantRow {
  id: string;
  name: string;
  timezone: string;
  createdAt: string;
  _count: { users: number };
}

const DEVICE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const EMPTY = { name: "", timezone: DEVICE_ZONE, adminName: "", email: "", password: "" };

// For whoever runs Dinovo: add a restaurant and hand its first admin a login.
export function RestaurantsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const { data: restaurants, isError } = useQuery<RestaurantRow[]>({
    queryKey: ["platform", "restaurants"],
    queryFn: () => api.get("/platform/restaurants").then((res) => res.data),
  });
  const create = useMutation({
    mutationFn: () =>
      api.post("/platform/restaurants", {
        name: form.name,
        timezone: form.timezone,
        admin: { name: form.adminName, email: form.email, password: form.password },
      }),
    onSuccess: () => {
      setForm(EMPTY);
      return queryClient.invalidateQueries({ queryKey: ["platform", "restaurants"] });
    },
  });

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100">Restaurants</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          Everyone using Dinovo. Each restaurant's guests and bookings are private to its own staff, so you can't see them here.
        </p>
      </div>

      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
        className="grid grid-cols-1 gap-3 rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:grid-cols-2"
      >
        <h2 className="col-span-full text-sm font-semibold text-gray-700 dark:text-gray-300">Add a restaurant</h2>
        {create.isError && (
          <div className="col-span-full">
            <FormError message={apiErrorMessage(create.error, "Failed to add the restaurant")} />
          </div>
        )}
        <FormField label="Restaurant name">
          <input required maxLength={100} value={form.name} onChange={(e) => set({ name: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField label="Timezone">
          <select value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} className={INPUT_CLASS}>
            {timezoneOptions(DEVICE_ZONE).map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="First admin's name">
          <input required value={form.adminName} onChange={(e) => set({ adminName: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField label="First admin's email">
          <input type="email" required value={form.email} onChange={(e) => set({ email: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField
          label="Temporary password"
          hint="Give it to them yourself, and ask them to change it from the menu."
          className="col-span-full"
        >
          <input
            type="text"
            required
            minLength={8}
            autoComplete="off"
            value={form.password}
            onChange={(e) => set({ password: e.target.value })}
            className={INPUT_CLASS}
          />
        </FormField>
        <div className="col-span-full flex items-center gap-3">
          <button type="submit" disabled={create.isPending} className={PRIMARY_BUTTON_CLASS}>
            {create.isPending ? "Adding..." : "Add restaurant"}
          </button>
          {create.isSuccess && (
            <span role="status" className="text-sm text-green-700 dark:text-green-400">
              Added
            </span>
          )}
        </div>
      </form>

      {isError && <FormError message="Failed to load restaurants." />}
      {restaurants && (
        <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
          {restaurants.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <div className="font-medium text-gray-900 dark:text-gray-100">{r.name}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {r.timezone.replace(/_/g, " ")} · added {new Date(r.createdAt).toLocaleDateString()}
                </div>
              </div>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {r._count.users} {r._count.users === 1 ? "account" : "accounts"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

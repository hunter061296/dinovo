import { useEffect, type ReactNode } from "react";
import type { PublicRestaurant } from "../lib/publicBooking";

// The frame around the pages guests see. No menu, no staff wording.
export function PublicPage({ title, restaurant, children }: { title: string; restaurant?: PublicRestaurant; children: ReactNode }) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8 dark:bg-gray-900 sm:py-12">
      <main className="mx-auto flex w-full max-w-lg flex-col gap-5">
        {restaurant && (
          <header>
            <h1 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">{restaurant.name}</h1>
            <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-gray-500 dark:text-gray-400">
              {restaurant.address && <span>{restaurant.address}</span>}
              {restaurant.phone && (
                <a href={`tel:${restaurant.phone}`} className="text-accent-600 hover:underline dark:text-accent-400">
                  {restaurant.phone}
                </a>
              )}
              {restaurant.website && (
                <a href={restaurant.website} className="text-accent-600 hover:underline dark:text-accent-400">
                  Website
                </a>
              )}
            </p>
          </header>
        )}
        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">{children}</div>
      </main>
    </div>
  );
}

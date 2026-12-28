import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "../../lib/api";
import type { Guest } from "../../lib/reservations";
import { FormError, FormField, INPUT_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../FormField";
import { ModalBackdrop, ModalCloseButton, ModalPanel } from "../Modal";

const contact = (g: Guest) => [g.phone, g.email].filter(Boolean).join(" · ") || "No contact info";

// Finds this guest's duplicate profile and folds it into the one being viewed.
export function MergeGuestModal({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const queryClient = useQueryClient();
  // Duplicates usually share a last name, so start there.
  const [search, setSearch] = useState(guest.lastName);
  const [debounced, setDebounced] = useState(search);
  const [duplicate, setDuplicate] = useState<Guest | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { data: results } = useQuery<Guest[]>({
    queryKey: ["guests", "list", debounced],
    queryFn: () => api.get("/guests", { params: { search: debounced } }).then((res) => res.data),
    enabled: debounced.length > 0,
  });
  const matches = debounced ? (results ?? []).filter((g) => g.id !== guest.id) : [];

  const merge = useMutation({
    mutationFn: (duplicateId: string) => api.post(`/guests/${guest.id}/merge`, { duplicateId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries();
      onClose();
    },
  });

  return (
    <ModalBackdrop onClick={onClose}>
      <ModalPanel
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-md flex-col gap-3 rounded-lg bg-white p-5 shadow-xl dark:bg-gray-800"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Merge a duplicate</h2>
          <ModalCloseButton onClick={onClose} />
        </div>
        <FormError message={apiErrorMessage(merge.error, "Failed to merge guests")} />
        {duplicate ? (
          <>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Move{" "}
              <strong>
                {duplicate.firstName} {duplicate.lastName}
              </strong>{" "}
              ({contact(duplicate)}) into{" "}
              <strong>
                {guest.firstName} {guest.lastName}
              </strong>{" "}
              ({contact(guest)})?
            </p>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Visits, tags and notes are combined. Where both profiles have a name, phone or email, the one you're viewing is kept. The
              duplicate is then removed, which can't be undone.
            </p>
            <div className="mt-2 flex justify-end gap-2">
              <button type="button" onClick={() => setDuplicate(null)} className={SECONDARY_BUTTON_CLASS}>
                Back
              </button>
              <button type="button" disabled={merge.isPending} onClick={() => merge.mutate(duplicate.id)} className={PRIMARY_BUTTON_CLASS}>
                {merge.isPending ? "Merging..." : "Merge"}
              </button>
            </div>
          </>
        ) : (
          <>
            <FormField label="Find the duplicate profile">
              <input
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, phone or email"
                className={INPUT_CLASS}
              />
            </FormField>
            <ul className="max-h-64 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-700">
              {matches.map((g) => (
                <li key={g.id}>
                  <button
                    type="button"
                    onClick={() => setDuplicate(g)}
                    className="w-full rounded-md px-2 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700"
                  >
                    <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">
                      {g.firstName} {g.lastName}
                    </span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {contact(g)} · {g.visitCount} visits
                    </span>
                  </button>
                </li>
              ))}
              {results && matches.length === 0 && <li className="py-2 text-sm text-gray-400 dark:text-gray-500">No other guests found.</li>}
            </ul>
          </>
        )}
      </ModalPanel>
    </ModalBackdrop>
  );
}

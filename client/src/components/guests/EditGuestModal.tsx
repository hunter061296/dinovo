import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "../../lib/api";
import type { Guest } from "../../lib/reservations";
import { FormError, FormField, INPUT_CLASS, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from "../FormField";
import { ModalBackdrop, ModalCloseButton, ModalPanel } from "../Modal";

export function EditGuestModal({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    firstName: guest.firstName,
    lastName: guest.lastName,
    phone: guest.phone ?? "",
    email: guest.email ?? "",
  });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  const save = useMutation({
    mutationFn: () => api.patch(`/guests/${guest.id}`, form),
    onSuccess: async () => {
      // The name also appears on reservations and seated tables.
      await queryClient.invalidateQueries();
      onClose();
    },
  });

  return (
    <ModalBackdrop onClick={onClose}>
      <ModalPanel
        as="form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-md flex-col gap-3 rounded-lg bg-white p-5 shadow-xl dark:bg-gray-800"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Edit guest</h2>
          <ModalCloseButton onClick={onClose} />
        </div>
        <FormError message={apiErrorMessage(save.error, "Failed to save guest")} />
        <div className="grid grid-cols-2 gap-3">
          <FormField label="First name">
            <input required maxLength={100} value={form.firstName} onChange={(e) => set({ firstName: e.target.value })} className={INPUT_CLASS} />
          </FormField>
          <FormField label="Last name">
            <input required maxLength={100} value={form.lastName} onChange={(e) => set({ lastName: e.target.value })} className={INPUT_CLASS} />
          </FormField>
        </div>
        <FormField label="Phone">
          <input type="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <FormField label="Email">
          <input type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} className={INPUT_CLASS} />
        </FormField>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY_BUTTON_CLASS}>
            Cancel
          </button>
          <button type="submit" disabled={save.isPending} className={PRIMARY_BUTTON_CLASS}>
            {save.isPending ? "Saving..." : "Save"}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

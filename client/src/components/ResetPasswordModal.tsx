import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, apiErrorMessage } from "../lib/api";
import type { AuthUser } from "../lib/types";
import { ModalBackdrop, ModalCloseButton, ModalPanel } from "./Modal";

export function ResetPasswordModal({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const [password, setPassword] = useState("");

  const save = useMutation({
    mutationFn: () => api.patch(`/users/${user.id}`, { password }),
  });
  const error = apiErrorMessage(save.error, "Failed to reset password");

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  if (save.isSuccess) {
    return (
      <ModalBackdrop onClick={onClose}>
        <ModalPanel onClick={(e) => e.stopPropagation()} className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl dark:bg-gray-800">
          <h2 className="mb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">Reset password</h2>
          <p role="status" className="text-sm text-gray-600 dark:text-gray-300">
            Password reset for {user.name}. Give them the temporary password, and ask them to change it from the menu.
          </p>
          <div className="mt-5 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-700"
            >
              Done
            </button>
          </div>
        </ModalPanel>
      </ModalBackdrop>
    );
  }

  return (
    <ModalBackdrop onClick={onClose}>
      <ModalPanel
        as="form"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl dark:bg-gray-800"
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Reset password</h2>
          <ModalCloseButton onClick={onClose} />
        </div>
        <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
          {user.name} will be signed out everywhere and will need this password to sign back in.
        </p>
        {error && <div className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</div>}
        <label className="mb-3 block text-sm">
          <span className="mb-1 block font-medium text-gray-700 dark:text-gray-300">Temporary password</span>
          <input
            type="text"
            required
            minLength={8}
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-gray-300 px-3 py-2 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
          />
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className="rounded-md bg-accent-600 px-4 py-2 text-sm font-medium text-white hover:bg-accent-700 disabled:opacity-60"
          >
            {save.isPending ? "Saving..." : "Reset password"}
          </button>
        </div>
      </ModalPanel>
    </ModalBackdrop>
  );
}

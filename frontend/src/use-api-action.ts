import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { error as notifyError, success as notifySuccess, useConfirm } from './core';
import { refreshAfterMutation } from './data-sync';
import { useAsyncAction } from './use-async-action';
import { performApiAction, type ApiActionSpec } from './api-action';

/**
 * Shared write handling for pages and dialogs.
 *
 * - `busy` locks immediately (before the next render) and until the refresh finished.
 * - `failure` holds the last error for an inline `ErrorBox`; with `notifyErrors`
 *   it is also shown as a notification (for actions outside a dialog).
 * - Returns `true` only when the write succeeded.
 */
export function useApiAction(options: { notifyErrors?: boolean } = {}) {
  const cache = useQueryClient(),
    ask = useConfirm();
  const action = useAsyncAction({ onError: options.notifyErrors ? notifyError : undefined });
  const { run, busy } = action;
  const send = useCallback(
    async <T>(spec: ApiActionSpec<T>): Promise<boolean> => {
      if (busy) return false;
      if (spec.confirm && !(await ask(spec.confirm))) return false;
      return run(() =>
        performApiAction(spec, {
          refresh: (path) => refreshAfterMutation(cache, path),
          notify: notifySuccess,
        }),
      );
    },
    [ask, busy, cache, run],
  );
  return { ...action, send };
}

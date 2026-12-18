// Pure write sequence, kept free of React and UI imports so it can be unit tested.

/** Same shape `useConfirm` accepts: a message or a full question. */
export type Question =
  | string
  | { message: string; title?: string; initial?: string; cancel?: boolean; confirmLabel?: string };

/** One save, delete or other write, described declaratively. */
export type ApiActionSpec<T> = {
  /** Asked first. Declining ends the action without any request. */
  confirm?: Question;
  /** The write itself, usually a single `api(...)` call. */
  request: () => Promise<T>;
  /** Runs after a successful write, before refreshing (close dialogs, store ids). */
  onDone?: (result: T) => void | Promise<void>;
  /** API path of the write; its dependent views are refreshed via data-sync. */
  refresh?: string;
  /** Message shown after the refresh. */
  success?: string | ((result: T) => string | undefined);
};

export type ApiActionDeps = {
  refresh: (path: string) => Promise<unknown>;
  notify: (message: string) => void;
};

/**
 * The fixed order every write follows: request, follow-up, refresh, message.
 * Errors propagate to the caller unchanged; nothing is retried automatically.
 */
export async function performApiAction<T>(spec: ApiActionSpec<T>, deps: ApiActionDeps): Promise<T> {
  const result = await spec.request();
  await spec.onDone?.(result);
  if (spec.refresh) await deps.refresh(spec.refresh);
  const message = typeof spec.success === 'function' ? spec.success(result) : spec.success;
  if (message) deps.notify(message);
  return result;
}

import { useCallback, useEffect, useRef, useState } from 'react';

/** One immediate lock for save/delete/upload actions, including post-save refresh. */
export function useAsyncAction(
  options: { onSuccess?: () => Promise<unknown>; onError?: (error: unknown) => void } = {},
) {
  const lock = useRef(false),
    mounted = useRef(true),
    latest = useRef(options);
  latest.current = options;
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback(async (action: () => Promise<unknown>): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true;
    if (mounted.current) {
      setBusy(true);
      setFailure(null);
    }
    try {
      await action();
      await latest.current.onSuccess?.();
      return true;
    } catch (error) {
      if (mounted.current) {
        setFailure(error);
        latest.current.onError?.(error);
      }
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);
  /** True from the first moment of an action, before `busy` re-renders. */
  const locked = useCallback(() => lock.current, []);
  return { busy, failure, setFailure, run, locked };
}

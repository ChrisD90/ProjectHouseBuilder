import { createContext, useContext, useEffect, useRef } from 'react';

/** Provided by the app shell; blocks navigation while any registered form is dirty. */
export const GuardContext = createContext<(guard: () => boolean) => () => void>(() => () => {});

/** Registers unsaved input with the navigation guard for as long as the component lives. */
export function useDirtyGuard(dirty: boolean) {
  const register = useContext(GuardContext);
  const ref = useRef(dirty);
  ref.current = dirty;
  useEffect(() => register(() => ref.current), [register]);
}

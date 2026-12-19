import { useCallback, useRef } from 'react';

/**
 * Several writes to one record from the same open dialog.
 *
 * The dialog and its forms remember the record version they were opened with, so a
 * second write would be refused as a conflict. After each of this dialog's own successful
 * writes, advance exactly those remembered versions that still match the version from
 * before the write. Changes made elsewhere in the meantime are still detected.
 */
export function useOwnWrites<T extends HTMLElement = HTMLDivElement>() {
  const root = useRef<T>(null);
  const write = useCallback(async <R>(resource: string, request: () => Promise<R>): Promise<R> => {
    const requests = (window as any).PHBRequests;
    const dialog = root.current?.closest('[role="dialog"]');
    const nodes = dialog ? [dialog, ...dialog.querySelectorAll('form')] : [];
    const before = nodes.map((node) => requests?.version(node, resource));
    const result = await request();
    nodes.forEach((node, index) => requests?.acknowledge(node, resource, before[index]));
    return result;
  }, []);
  return { root, write };
}

import { useSyncExternalStore } from 'react';
import type { Row } from './core';
import {
  companyOptions,
  formatDate,
  formatDateTime,
  formatMoney,
  setSettings,
  settingsSnapshot,
  type DisplaySettings,
} from './runtime/display';
export type { DisplaySettings };
const subscribe = (fn: () => void) => {
  window.addEventListener('phb-display-change', fn);
  return () => window.removeEventListener('phb-display-change', fn);
};
export function useDisplaySettings(): DisplaySettings {
  return JSON.parse(useSyncExternalStore(subscribe, settingsSnapshot));
}
export const setDisplaySettings = (settings: Partial<DisplaySettings>) => setSettings(settings);
export const displayDate = (value: unknown, options?: Intl.DateTimeFormatOptions): string =>
  formatDate(value, options);
export const displayDateTime = (value: unknown): string => formatDateTime(value);
export const displayMoney = (value: unknown, currency = 'EUR'): string =>
  formatMoney(value, currency);
export const companyChoices = (
  rows: Row[],
  label?: (row: Row) => string,
): { value: string; label: string }[] => companyOptions(rows, label);
export function notifyCompanyFavorites() {
  window.dispatchEvent(new Event('phb-company-favorites'));
}

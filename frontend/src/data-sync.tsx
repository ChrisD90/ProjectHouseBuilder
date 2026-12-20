import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { projectID } from './project-context';

// Dependency groups describe derived views, not writes or automatic booking effects.
const shared = [
  'projects',
  'cost-dashboard',
  'companion-finance',
  'companion-liquidity',
  'companion-search',
  'assistant-contexts',
];
const sources = ['work-sources', 'photo-sources'];
export function changedQueries(path: string): string[] {
  const family = path.replace(/^\/api\//, '').split('/')[0];
  const groups: Record<string, string[]> = {
    receipts: [
      'receipt-editor',
      'receipt-finance',
      'receipt-till-sources',
      'financing',
      'finance-scenario',
      'finance-scenarios',
      'receipts-native',
      'unpaid-receipts',
      'receipt-terms',
      'companion-receipts',
      'self-work',
      'companion-company',
    ],
    offers: [
      'offers-native',
      'offer-versions',
      'receipt-editor',
      'financing',
      'expiring-offers',
      'finance-scenario',
      'finance-scenarios',
      'inbox-offers',
      'receipts-native',
      'unpaid-receipts',
      'companion-company',
      'companion-versions',
      'funding-plan',
      'funding-plan-options',
    ],
    'offer-costs': ['legacy-cost', 'legacy-costs', 'receipts-native'],
    financing: [
      'receipt-editor',
      'receipt-finance',
      'receipt-till-sources',
      'financing',
      'finance-scenario',
      'finance-scenarios',
      'receipts-native',
      'unpaid-receipts',
      'companion-receipts',
    ],
    'calendar-events': [
      'calendar-events',
      'calendar-event-detail',
      'time-tracking',
      'time-person',
      'companion',
    ],
    contractors: [
      'master',
      'receipt-editor',
      'calendar-events',
      'time-tracking',
      'companion-company',
      'offer-context',
      'offers-native',
    ],
    trades: ['master', 'receipt-editor', 'calendar-trades', 'calendar-events'],
    categories: ['master', 'receipt-editor', 'offers-native'],
    'self-work': ['self-work', 'companion-shopping', 'receipts-native', 'receipt-editor'],
    'project-work': ['work'],
    companion: ['companion', 'companion-shopping', 'companion-company', 'companion-documents'],
    'time-people': ['time-tracking', 'time-person'],
    'time-entries': ['time-tracking', 'time-person'],
    photos: ['photos', 'photo-counts', 'photo-tags', 'photo-detail'],
    'photo-tags': ['photos', 'photo-counts', 'photo-tags', 'photo-detail'],
    documents: ['documents', 'document-versions', 'companion-documents'],
    'document-inbox': ['document-inbox'],
    // Funding views list linked documents, including their current version.
    'project-documents': [
      'documents',
      'document-versions',
      'companion-documents',
      'funding-document-options',
      'energy',
      'funding-plan',
      'funding-plan-options',
    ],
    'import-jobs': ['jobs', 'inbox-documents', 'inbox-offers', 'receipts-native', 'offers-native'],
    funding: ['energy', 'funding-plan', 'funding-plan-options', 'funding-document-options'],
    'finance-scenarios': ['finance-scenario', 'finance-scenarios'],
    projects: ['projects', 'current-project'],
    backup: ['tour-backup', 'companion-backup'],
    costs: ['legacy-cost', 'legacy-costs'],
    budget: ['legacy-cost', 'legacy-costs', 'receipt-editor', 'offer-context'],
  };
  return groups[family] ? [...new Set([...groups[family], ...shared, ...sources])] : ['projects'];
}
const pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
function flush(cache: QueryClient) {
  clearTimeout(timer);
  const keys = new Set(pending);
  pending.clear();
  if (!keys.size) return Promise.resolve();
  return cache.invalidateQueries(
    { predicate: (query) => keys.has(String(query.queryKey[0])) },
    { cancelRefetch: false },
  );
}
/** An explicit save can await the same dependency refresh already queued by transport. */
export function refreshAfterMutation(cache: QueryClient, path: string) {
  changedQueries(path).forEach((key) => pending.add(key));
  return flush(cache);
}
export function DataSync() {
  const cache = useQueryClient();
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail || typeof detail.path !== 'string') return;
      const keys = detail.project === projectID ? changedQueries(detail.path) : ['projects'];
      keys.forEach((key) => pending.add(key));
      clearTimeout(timer);
      timer = setTimeout(() => {
        void flush(cache);
      }, 120);
    };
    window.addEventListener('phb-data-changed', receive);
    return () => {
      clearTimeout(timer);
      pending.clear();
      window.removeEventListener('phb-data-changed', receive);
    };
  }, [cache]);
  return null;
}

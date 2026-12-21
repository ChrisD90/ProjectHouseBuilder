/**
 * One transport contract for every API call: project header, edit-conflict tokens
 * (If-Match), idempotency keys for financing writes, timeouts and the conflict and
 * "outcome unknown" notices. Writes are never retried automatically.
 */
import { emitDataChange } from './recovery-store';

type Values = Record<string, unknown>;
type Change = { current?: unknown; incoming?: unknown };
type NoticeDetail = {
  error?: string;
  code?: string;
  actual?: string;
  changes?: Record<string, Change>;
  operation_key?: string | null;
  project_id?: string;
  original?: Values | null;
  draft?: Values | null;
  current?: Values | null;
  apply?: ((fields: string[]) => Promise<void>) | null;
  reload?: () => void;
};
type Kind = 'conflict' | 'uncertain';

/** The browser's own fetch, captured by installRequests before it is replaced. */
let nativeFetch: typeof fetch = (...args) => fetch(...args);
/** Latest version token per resource path, as reported by the server. */
const versions = new Map<string, string>();
/** Version tokens a form or dialog was opened with. */
const snapshots = new WeakMap<Element, Map<string, string>>();
/** Field values a form or dialog was opened with, for the conflict comparison. */
const baselines = new WeakMap<Element, Values>();
let lastForm: HTMLFormElement | null = null;

const LABELS: Record<string, string> = {
  notes: 'Notizen',
  name: 'Name',
  title: 'Titel',
  supplier: 'Lieferant',
  invoice_number: 'Rechnungsnummer',
  gross_amount: 'Bruttobetrag',
  paid_amount: 'Bezahlt',
  contractor_id: 'Firma',
  offer_id: 'Angebot',
  budget_line_id: 'Kostenplanposition',
  description: 'Beschreibung',
  trade: 'Gewerk',
  due_date: 'Zahlungsziel',
  document_date: 'Rechnungsdatum',
  phone: 'Telefon',
  mobile: 'Mobiltelefon',
  email: 'E-Mail',
  address: 'Adresse',
  website: 'Website',
  contact: 'Ansprechpartner',
  contact_secondary: 'Weiterer Ansprechpartner',
  kind: 'Art',
  category: 'Kategorie',
  amount: 'Betrag',
  principal: 'Kreditsumme',
  interest_rate: 'Zinssatz',
  monthly_payment: 'Monatliche Rate',
  opening_balance: 'Anfangsguthaben',
  reserve: 'Reserve',
  expected: 'Erwartete Förderung',
  confirmed: 'Bestätigte Förderung',
  received: 'Erhaltene Förderung',
  status: 'Status',
  start_date: 'Anfangsdatum',
  end_date: 'Enddatum',
  duration: 'Dauer',
  planned_end: 'Geplantes Ende',
  usage: 'Nutzung',
};
const caption = (field: string) => LABELS[field] || field.replaceAll('_', ' ');
const isWrite = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method);
const owner = () =>
  String(
    location.pathname.match(/^\/p\/(\d+)/)?.[1] ||
      new URLSearchParams(location.search).get('project_id') ||
      1,
  );
const storagePrefix = () => `phb-operation:${owner()}:`;
const newKey = () =>
  globalThis.crypto?.randomUUID?.().replaceAll('-', '') ||
  Date.now().toString(36) +
    Math.random().toString(36).slice(2) +
    Math.random().toString(36).slice(2);
/** The record path whose version token guards a write to `path`. */
export const canonicalResource = (path: string) =>
  path
    .replace(/\/funding\/plans\//, '/funding/')
    .replace('/api/offer-costs/', '/api/costs/')
    .match(/^\/api\/(?:financing\/(?:loans|equity)|budget\/lines|[^/]+)\/\d+/)?.[0];

const activeForm = () => {
  const dialog = lastForm?.closest('dialog');
  return lastForm?.isConnected && (!dialog || dialog.open) ? lastForm : null;
};
const focusedForm = () => (document.activeElement as Element | null)?.closest('form') ?? null;

/** Remembers the version tokens (and optionally field values) a form or dialog was opened with. */
export function snapshot(node: Element | null | undefined, original?: Values | null) {
  if (!node) return;
  snapshots.set(node, new Map(versions));
  if (original) baselines.set(node, JSON.parse(JSON.stringify(original)));
  for (const form of node.querySelectorAll('form')) snapshot(form, original);
}
// Topmost dialog first. DOM order alone is not stacking order: portals of lazily
// loaded pages are appended after the app-wide confirmation dialog.
function layer(node: Element) {
  let z = 0;
  for (let n: Element | null = node; n && n !== document.body; n = n.parentElement) {
    const value = parseInt(getComputedStyle(n).zIndex, 10);
    if (!Number.isNaN(value)) z = Math.max(z, value);
  }
  return z;
}
function openDialogs() {
  return Array.from(document.querySelectorAll('dialog[open],[role="dialog"]'))
    .reverse()
    .map((node, index) => ({ node, index, z: layer(node) }))
    .sort((a, b) => b.z - a.z || a.index - b.index)
    .map((entry) => entry.node);
}
const candidates = () =>
  [activeForm(), focusedForm(), ...openDialogs()].filter((node): node is Element => !!node);
function baseline() {
  for (const node of candidates()) if (baselines.has(node)) return baselines.get(node)!;
  return null;
}
function expected(path: string) {
  for (const node of candidates()) {
    const saved = snapshots.get(node);
    if (saved?.has(path)) return saved.get(path);
  }
  return versions.get(path);
}
/** Same value for the user, e.g. '' and null, or 12 and '12' in amount and ID fields. */
export function equivalent(key: string, a: unknown, b: unknown) {
  if (a == null || a === '') return b == null || b === '';
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (
    /_id$|^(amount|gross|net|vat|.*_amount|estimate|offer|committed|principal|expected|confirmed|received)$/.test(
      key,
    )
  )
    return Number(a) === Number(b);
  return JSON.stringify(a) === JSON.stringify(b);
}

function remember(name: string, value: unknown) {
  try {
    sessionStorage.setItem(name, JSON.stringify(value));
  } catch {}
}
function forget(name: string) {
  try {
    sessionStorage.removeItem(name);
  } catch {}
}
function recall(name: string): { key?: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(name) || 'null');
  } catch {
    return null;
  }
}
/** Stable digest of a request body, so a repeated identical write reuses its idempotency key. */
async function signature(body: BodyInit | null | undefined) {
  let text = typeof body === 'string' ? body : '';
  if (body instanceof FormData) {
    const parts: unknown[] = [];
    for (const [name, value] of body.entries())
      parts.push([
        name,
        value instanceof File ? [value.name, value.size, value.lastModified] : value,
      ]);
    text = JSON.stringify(parts);
  }
  const bytes = new TextEncoder().encode(text);
  if (crypto.subtle)
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('');
  let hash = 2166136261;
  for (const v of bytes) hash = Math.imul(hash ^ v, 16777619);
  return String(hash >>> 0) + ':' + bytes.length;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text: string, onclick: () => void) {
  const node = element('button', text);
  node.type = 'button';
  node.onclick = onclick;
  return node;
}

/** Shows the conflict or "outcome unknown" notice; the user's input always stays. */
export function notify(kind: Kind, detail: NoticeDetail) {
  document.dispatchEvent(new CustomEvent('phb-request-' + kind, { detail }));
  document.getElementById('phbRequestNotice')?.remove();
  const dialog = element('dialog');
  dialog.id = 'phbRequestNotice';
  dialog.className = 'phb-request-notice';
  dialog.append(element('h2', kind === 'conflict' ? 'Änderungen vergleichen' : 'Vorgang prüfen'));
  const message = element(
    'p',
    detail.error || 'Die Antwort ist noch nicht bestätigt. Deine Eingaben bleiben erhalten.',
  );
  dialog.append(message);
  if (detail.changes) {
    const list = element('dl');
    for (const [field, values] of Object.entries(detail.changes))
      list.append(
        element('dt', caption(field)),
        element(
          'dd',
          'Aktuell: ' +
            String(values.current ?? 'leer') +
            ' · Deine Eingabe: ' +
            String(values.incoming ?? 'leer'),
        ),
      );
    dialog.append(list);
  }
  if (detail.operation_key) {
    const key = detail.operation_key;
    const check = button('Status erneut prüfen', async () => {
      check.disabled = true;
      try {
        const response = await nativeFetch('/api/operations/' + encodeURIComponent(key), {
          headers: { 'X-PHB-Project': detail.project_id || owner() },
        });
        const state = await response.json();
        message.textContent =
          state.state === 'done'
            ? 'Der Vorgang wurde erfolgreich gespeichert. Bitte die Fachansicht aktualisieren.'
            : state.message ||
              'Der Ausgang ist noch unklar. Bitte zuerst die Buchungen in der Fachansicht prüfen.';
      } catch {
        message.textContent = 'Status nicht erreichbar. Bitte später erneut prüfen.';
      } finally {
        check.disabled = false;
      }
    });
    dialog.append(check);
  }
  const close = button('Zurück zu meinen Eingaben', () => {
    dialog.close();
    dialog.remove();
    document.dispatchEvent(new CustomEvent('phb-request-notice-closed'));
  });
  if (kind === 'conflict') {
    const selected = new Set<string>(),
      values = detail.original,
      desired = detail.draft,
      current = detail.current;
    const fields =
      values && desired && current
        ? Object.keys(desired).filter(
            (field) => field in values && !equivalent(field, values[field], desired[field]),
          )
        : [];
    const canMerge =
      fields.length > 0 &&
      fields.every(
        (field) =>
          field in current! && (desired![field] === null || typeof desired![field] !== 'object'),
      );
    if (canMerge && detail.apply && values && desired && current) {
      const apply = detail.apply,
        choices = element('fieldset');
      choices.append(element('legend', 'Welche eigenen Änderungen möchtest du speichern?'));
      for (const field of fields) {
        const label = element('label'),
          check = element('input');
        check.type = 'checkbox';
        const collision =
          !equivalent(field, values[field], current[field]) &&
          !equivalent(field, desired[field], current[field]);
        check.checked = !collision;
        if (check.checked) selected.add(field);
        check.onchange = () => {
          if (check.checked) selected.add(field);
          else selected.delete(field);
        };
        label.append(
          check,
          document.createTextNode(
            caption(field) +
              ': ' +
              String(desired[field]) +
              (collision ? ' (überschreibt die zwischenzeitliche Änderung)' : ''),
          ),
        );
        choices.append(label);
      }
      const save = button('Ausgewählte Änderungen speichern', async () => {
        if (!selected.size) {
          message.textContent = 'Bitte mindestens eine eigene Änderung auswählen.';
          return;
        }
        save.disabled = true;
        try {
          await apply([...selected]);
          close.click();
          detail.reload?.();
        } catch (error) {
          message.textContent = (error as Error).message;
        } finally {
          save.disabled = false;
        }
      });
      dialog.append(choices, save);
    }
    if (detail.reload) {
      const reload = detail.reload;
      dialog.append(
        button('Eigene Eingaben verwerfen und aktuellen Stand laden', () => {
          close.click();
          reload();
        }),
      );
    }
    if (detail.draft) {
      const saved = element('details'),
        text = element('textarea');
      text.readOnly = true;
      text.value = Object.entries(detail.draft)
        .map(
          ([field, value]) =>
            caption(field) +
            ': ' +
            (typeof value === 'object' ? JSON.stringify(value) : String(value ?? '')),
        )
        .join('\n');
      text.setAttribute('aria-label', 'Eigene Eingaben');
      text.rows = 6;
      saved.append(element('summary', 'Eigene Eingaben zum Kopieren anzeigen'), text);
      dialog.append(saved);
    }
  }
  dialog.append(close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close.click();
  });
  document.body.append(dialog);
  dialog.showModal();
}

/** Version token a form or dialog was opened with. */
export const versionOf = (node: Element, path: string) => snapshots.get(node)?.get(path);
/**
 * A child dialog can acknowledge its own successful write to the same resource.
 * Advance only matching old tokens, never field baselines or unrelated resources.
 */
export function acknowledge(node: Element, path: string, previous: string | undefined) {
  const saved = snapshots.get(node),
    latest = versions.get(path);
  if (previous && saved?.get(path) === previous && latest) saved.set(path, latest);
}

const SERVER_MESSAGES: Record<number, string> = {
  413: 'Die Dateien sind zu groß. Bitte Dateigröße und Anzahl reduzieren.',
  502: 'Der Server ist vorübergehend nicht erreichbar.',
  504: 'Der Server benötigt zu lange. Bitte zuerst den aktuellen Stand prüfen.',
};

async function guardedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const request = input instanceof Request ? input : null,
    url = new URL(request?.url || String(input), location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/'))
    return nativeFetch(input, init);
  const method = (init.method || request?.method || 'GET').toUpperCase(),
    write = isWrite(method);
  const requestForm = activeForm() || focusedForm();
  const headers = new Headers(init.headers || request?.headers),
    resource = canonicalResource(url.pathname);
  if (!headers.has('X-PHB-Project')) headers.set('X-PHB-Project', owner());
  if (write && resource && !headers.has('If-Match')) {
    const token = expected(resource);
    if (token) headers.set('If-Match', token);
  }
  let operation: string | null = null,
    storage: string | null = null;
  if (write && url.pathname.startsWith('/api/financing/')) {
    storage = storagePrefix() + method + ':' + url.pathname + ':' + (await signature(init.body));
    operation = recall(storage)?.key || newKey();
    headers.set('Idempotency-Key', operation);
    remember(storage, { key: operation, path: url.pathname, created: Date.now() });
  }
  const controller = new AbortController(),
    abort = () => controller.abort();
  const external = init.signal || request?.signal;
  external?.addEventListener('abort', abort, { once: true });
  if (external?.aborted) abort();
  const timeout = setTimeout(
    abort,
    init.body instanceof FormData || url.pathname.includes('/ai/')
      ? 240000
      : write
        ? 120000
        : 30000,
  );
  try {
    const response = await nativeFetch(input, { ...init, headers, signal: controller.signal });
    if (response.status === 401) return response;
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      if (response.ok) return response;
      const message =
        SERVER_MESSAGES[response.status] ||
        'Der Server konnte die Anfrage nicht abschließen (HTTP ' +
          response.status +
          '). Bitte den aktuellen Stand prüfen.';
      if (response.status < 500) {
        if (storage) forget(storage);
        return Response.json(
          { error: message, code: 'http_' + response.status },
          { status: response.status },
        );
      }
      throw Error(message);
    }
    const data = await response.clone().json();
    if (data?._version_transitions) {
      // A document added from a suspended funding form is our own side effect.
      // Advance only snapshots that still match its exact pre-change revision.
      if (response.ok)
        for (const [path, change] of Object.entries(
          data._version_transitions as Record<string, { before: string; after: string }>,
        )) {
          if (versions.get(path) === change.before) versions.set(path, change.after);
          for (const node of document.querySelectorAll('form,dialog,[role="dialog"]')) {
            const saved = snapshots.get(node);
            if (saved?.get(path) === change.before) saved.set(path, change.after);
          }
        }
      delete data._version_transitions;
    }
    if (data?._versions) {
      const reported = data._versions as Record<string, string>;
      for (const [path, token] of Object.entries(reported)) versions.set(path, token);
      // Advance only the record this form just saved, even if its values did not change.
      // Background reads and writes to unrelated records must never bless stale input.
      if (response.ok && write && resource && reported[resource] && requestForm?.isConnected) {
        for (const node of [requestForm, requestForm.closest('dialog,[role="dialog"]')])
          if (node && snapshots.has(node)) snapshots.get(node)!.set(resource, reported[resource]);
      }
      delete data._versions;
    }
    if (
      response.ok &&
      write &&
      !url.pathname.startsWith('/api/ai/') &&
      !url.pathname.endsWith('/preview') &&
      !url.pathname.includes('/ui-drafts/')
    )
      emitDataChange({
        project: Number(headers.get('X-PHB-Project') || owner()),
        path: url.pathname,
        method,
      });
    if (response.ok && storage) forget(storage);
    if (!response.ok && response.status < 500 && data?.code !== 'operation_pending' && storage)
      forget(storage);
    if (data?.code === 'edit_conflict') {
      let draft: Values | null = null;
      try {
        draft = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      } catch {}
      const sent = draft;
      notify('conflict', {
        ...data,
        original: baseline(),
        draft,
        reload: () => location.reload(),
        apply:
          data.actual && sent
            ? async (fields: string[]) => {
                const chosen = Object.fromEntries(fields.map((field) => [field, sent[field]])),
                  fresh = new Headers(headers);
                fresh.set('If-Match', data.actual);
                const result = await window.fetch(input, {
                  ...init,
                  headers: fresh,
                  body: JSON.stringify(chosen),
                });
                const answer = await result.json();
                if (!result.ok)
                  throw Error(answer.error || 'Die Änderungen konnten nicht gespeichert werden.');
              }
            : null,
      });
    }
    if (data?.code === 'operation_pending') notify('uncertain', { ...data, project_id: owner() });
    const resultHeaders = new Headers(response.headers);
    resultHeaders.delete('Content-Length');
    resultHeaders.delete('Content-Encoding');
    return new Response(JSON.stringify(data), {
      status: response.status,
      statusText: response.statusText,
      headers: resultHeaders,
    });
  } catch (error) {
    const message = controller.signal.aborted
      ? 'Die Anfrage hat keine rechtzeitige Antwort geliefert.'
      : (error as Error).message || 'Verbindung unterbrochen.';
    if (write)
      notify('uncertain', {
        error: message + ' Bitte vor einer erneuten Buchung zuerst den gespeicherten Stand prüfen.',
        operation_key: operation,
        project_id: owner(),
      });
    throw Error(message + (write ? ' Bitte zuerst den gespeicherten Stand prüfen.' : ''));
  } finally {
    clearTimeout(timeout);
    external?.removeEventListener('abort', abort);
  }
}

let installed = false;
export function installRequests() {
  if (installed) return;
  installed = true;
  nativeFetch = window.fetch.bind(window);
  document.addEventListener(
    'click',
    (event) => {
      const node = (event.target as Element | null)?.closest?.('button,input,select,textarea') as
        HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
      if (node?.form) lastForm = node.form;
    },
    true,
  );
  document.addEventListener(
    'submit',
    (event) => {
      lastForm = event.target as HTMLFormElement;
    },
    true,
  );
  document.addEventListener(
    'input',
    (event) => {
      const form = (event.target as Element | null)?.closest?.('form');
      if (form && !snapshots.has(form)) snapshot(form);
    },
    true,
  );
  const start = () =>
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('dialog[open],[role="dialog"]'))
        if (!snapshots.has(node)) snapshot(node);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
  window.fetch = guardedFetch;
}

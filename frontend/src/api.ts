import { projectID } from './project-context';

/** Plain HTTP client shared by every page. Kept free of UI imports so it stays testable. */
export type Row = Record<string, any>;
let writes = 0;
export async function api<T = Row>(
  path: string,
  method = 'GET',
  body?: unknown,
  ai = false,
  extraHeaders: Record<string, string> = {},
  options: { readOnly?: boolean } = {},
): Promise<T> {
  method = method.toUpperCase();
  const readOnly =
    method === 'POST' &&
    (/^\/api\/finance-scenarios\/\d+\/preview$/.test(path) ||
      path === '/api/calendar-hours/preview');
  const form = body instanceof FormData;
  const headers: Record<string, string> = { 'X-PHB-Project': String(projectID), ...extraHeaders };
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  if (ai) headers['X-PHB-AI'] = '1';
  const mutation = !options.readOnly && !readOnly && !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if (mutation) writes++;
  try {
    const r = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    let data;
    try {
      data = await r.json();
    } catch {
      throw Error(
        r.status === 413
          ? 'Die Dateien sind zu groß. Bitte Dateigröße und Anzahl reduzieren.'
          : 'Der Server konnte die Anfrage nicht abschließen (HTTP ' +
              r.status +
              '). Bitte den aktuellen Stand prüfen.',
      );
    }
    if (!r.ok)
      throw Object.assign(Error(data.error || 'Anfrage fehlgeschlagen.'), {
        status: r.status,
        code: data.code,
        details: data,
      });
    return data;
  } finally {
    if (mutation) writes--;
  }
}
export const hasWrites = () => writes > 0;

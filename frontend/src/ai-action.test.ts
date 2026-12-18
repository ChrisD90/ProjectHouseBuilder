import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAIAction } from './ai-action';
afterEach(() => vi.unstubAllGlobals());
describe('queued AI actions', () => {
  it('forwards the credit acknowledgement to the queue request', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ job: { id: 7 } }, { status: 202 }));
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('window', {});
    await runAIAction(
      'glossary_explain',
      { term: 'Mörtel', consent: true, plan_only: true },
      {
        background: true,
      },
    );
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toContain('/api/ai-actions');
    expect(init.headers['X-PHB-AI']).toBe('1');
    expect(JSON.parse(init.body)).toMatchObject({ action: 'glossary_explain', plan_only: true });
  });
  it('does not acknowledge credits on behalf of a payload without it', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ job: { id: 8 } }, { status: 202 }));
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('window', {});
    await runAIAction('glossary_explain', { term: 'Mörtel', consent: true }, { background: true });
    expect(JSON.parse(fetcher.mock.calls[0][1].body).plan_only).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { performApiAction } from './api-action';

describe('performApiAction', () => {
  it('runs request, follow-up, refresh and message in this order', async () => {
    const order: string[] = [];
    const result = await performApiAction(
      {
        request: async () => (order.push('request'), { id: 7 }),
        onDone: (saved) => void order.push('done:' + saved.id),
        refresh: '/api/contractors/7',
        success: (saved) => 'Firma ' + saved.id + ' gespeichert.',
      },
      {
        refresh: async (path) => void order.push('refresh:' + path),
        notify: (message) => void order.push('notify:' + message),
      },
    );
    expect(result).toEqual({ id: 7 });
    expect(order).toEqual([
      'request',
      'done:7',
      'refresh:/api/contractors/7',
      'notify:Firma 7 gespeichert.',
    ]);
  });

  it('stops after a failed write: no follow-up, refresh or success message', async () => {
    const deps = { refresh: vi.fn(), notify: vi.fn() };
    const onDone = vi.fn();
    await expect(
      performApiAction(
        {
          request: () => Promise.reject(new Error('Konflikt')),
          onDone,
          refresh: '/api/x',
          success: 'ok',
        },
        deps,
      ),
    ).rejects.toThrow('Konflikt');
    expect(onDone).not.toHaveBeenCalled();
    expect(deps.refresh).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });

  it('skips refresh and message when none are given', async () => {
    const deps = { refresh: vi.fn(), notify: vi.fn() };
    await performApiAction({ request: async () => null }, deps);
    expect(deps.refresh).not.toHaveBeenCalled();
    expect(deps.notify).not.toHaveBeenCalled();
  });
});

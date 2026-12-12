import { beforeEach, expect, it, vi } from 'vitest';
import type { Message } from '@/lib/ccAgent.types';
import { listMessagesFor } from '@/lib/makerTransport';
import { searchSessionHistory } from '../sessionHistorySearch';

vi.mock('@/lib/makerTransport', () => ({ listMessagesFor: vi.fn() }));
vi.mock('@/lib/makerChatStore', () => ({
  mapServerMessages: (rows: Message[]) => [...rows].reverse(),
}));

function message(n: number, role: Message['role'], content: string): Message {
  return {
    id: String(n),
    clientId: 'client-' + n,
    sessionId: 's',
    role,
    content,
    createdAt: new Date(n).toISOString(),
    toolUseId: null,
    agentMeta: null,
  };
}

beforeEach(() => vi.mocked(listMessagesFor).mockReset());

it('finds both speakers behind a whole page of newer messages and preserves their jump IDs', async () => {
  vi.mocked(listMessagesFor)
    .mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => message(200 - i, 'user', 'other')))
    .mockResolvedValueOnce([
      message(50, 'tool_result', 'needle'),
      message(48, 'assistant', 'after NEEDLE'),
      message(21, 'user', 'before needle'),
    ]);
  const pages = [];
  for await (const page of searchSessionHistory('s', 'needle', new AbortController().signal))
    pages.push(...page);
  expect(listMessagesFor).toHaveBeenLastCalledWith('s', { limit: 100, before: '101' });
  expect(pages.map((hit) => [hit.messageClientId, hit.preview])).toEqual([
    ['client-48', 'after NEEDLE'],
    ['client-21', 'before needle'],
  ]);
});

it('stops paging when the query changes or the view closes', async () => {
  const controller = new AbortController();
  vi.mocked(listMessagesFor).mockImplementation(async () => {
    controller.abort();
    return [message(1, 'user', 'needle')];
  });
  expect(await searchSessionHistory('s', 'needle', controller.signal).next()).toEqual({
    done: true,
    value: undefined,
  });
  expect(listMessagesFor).toHaveBeenCalledTimes(1);
});

it.each([
  ['', ['client-48', 'client-21']],
  ['night', ['client-21']],
])(
  'intersects a half-open millisecond range with query %j across history pages',
  async (query, ids) => {
    vi.mocked(listMessagesFor)
      .mockResolvedValueOnce(
        Array.from({ length: 100 }, (_, i) => message(200 - i, 'tool_use', 'night')),
      )
      .mockResolvedValueOnce([
        message(49, 'assistant', 'excluded'),
        message(48, 'assistant', 'morning'),
        message(21, 'user', 'night'),
        message(20, 'user', 'night'),
      ]);
    const collected = [];
    for await (const page of searchSessionHistory('s', query, new AbortController().signal, {
      fromMsInclusive: 21,
      toMsExclusive: 49,
    }))
      collected.push(...page);
    expect(vi.mocked(listMessagesFor).mock.calls).toEqual([
      ['s', { limit: 100, beforeTs: 49 }],
      ['s', { limit: 100, before: '101' }],
    ]);
    expect(collected.map((hit) => hit.messageClientId)).toEqual(ids);
  },
);

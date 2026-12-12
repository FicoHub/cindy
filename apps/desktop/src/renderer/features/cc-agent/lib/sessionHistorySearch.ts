import { findTextSearchHit, resolveUserDisplayText } from '@cindy/maker-shared/message-search';
import { listMessagesFor } from '@/lib/makerTransport';
import { mapServerMessages } from '@/lib/makerChatStore';

export interface SessionHistoryHit {
  messageId: string;
  messageClientId: string;
  role: 'user' | 'assistant';
  createdAt: string;
  preview: string;
}

export interface SessionHistoryDateRange {
  fromMsInclusive?: number;
  toMsExclusive?: number;
}

export async function* searchSessionHistory(
  sessionId: string,
  query: string,
  signal: AbortSignal,
  { fromMsInclusive, toMsExclusive }: SessionHistoryDateRange = {},
) {
  const keyword = query.trim();
  if (!keyword && fromMsInclusive === undefined && toMsExclusive === undefined) return;
  if (
    (fromMsInclusive !== undefined && !Number.isFinite(fromMsInclusive)) ||
    (toMsExclusive !== undefined && !Number.isFinite(toMsExclusive)) ||
    (fromMsInclusive !== undefined &&
      toMsExclusive !== undefined &&
      fromMsInclusive >= toMsExclusive)
  )
    return;
  const limit = 100;
  let before: string | undefined;
  const cursors = new Set<string>();
  while (!signal.aborted) {
    const rows = await listMessagesFor(
      sessionId,
      before === undefined && toMsExclusive !== undefined
        ? { limit, beforeTs: toMsExclusive }
        : { limit, before },
    );
    if (signal.aborted || !rows.length) return;
    const hits: SessionHistoryHit[] = [];
    const messages = mapServerMessages(
      rows.filter((row) => {
        if (row.role !== 'user' && row.role !== 'assistant') return false;
        const timestamp = Date.parse(row.createdAt);
        return (
          (fromMsInclusive === undefined || timestamp >= fromMsInclusive) &&
          (toMsExclusive === undefined || timestamp < toMsExclusive)
        );
      }),
    );
    for (const message of messages.reverse()) {
      if (
        !message.id ||
        !message.createdAt ||
        (message.role !== 'user' && message.role !== 'assistant')
      )
        continue;
      const text = message.role === 'user' ? resolveUserDisplayText(message) : message.content;
      const preview = keyword
        ? findTextSearchHit(
            { itemKey: message.id, sourceKey: message.clientId, label: message.role, text },
            keyword,
          )?.preview
        : text.trim().replace(/\s+/g, ' ').slice(0, 100);
      if (preview === undefined) continue;
      hits.push({
        messageId: message.id,
        messageClientId: message.clientId,
        role: message.role,
        createdAt: message.createdAt,
        preview,
      });
    }
    if (hits.length) yield hits;
    if (rows.length < limit && !rows.some((row) => row.agentMeta?.remoteRowsTrimmed)) return;
    const oldest = rows[rows.length - 1];
    if (fromMsInclusive !== undefined && Date.parse(oldest.createdAt) < fromMsInclusive) return;
    before = oldest.id;
    if (cursors.has(before)) return;
    cursors.add(before);
  }
}

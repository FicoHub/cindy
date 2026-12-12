// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SessionHistoryResults } from '../../SessionHistorySearch';
import { requestChatTaskFocus } from '@/features/right-sidebar/plugins/background-tasks/chatTaskFocusIntent';

vi.mock('@/features/right-sidebar/plugins/background-tasks/chatTaskFocusIntent', () => ({
  requestChatTaskFocus: vi.fn(),
}));
vi.mock('../sessionHistorySearch', () => ({ searchSessionHistory: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('opens the selected original message when two different speakers match the same keyword', () => {
  render(
    <SessionHistoryResults
      sessionId="session"
      hits={[
        {
          messageId: '21',
          messageClientId: 'u21',
          role: 'user',
          createdAt: '2026-12-01',
          preview: 'night needle',
        },
        {
          messageId: '48',
          messageClientId: 'a48',
          role: 'assistant',
          createdAt: '2026-12-02',
          preview: 'morning needle',
        },
      ]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /night needle/ }));
  fireEvent.click(screen.getByRole('button', { name: /morning needle/ }));
  expect(vi.mocked(requestChatTaskFocus).mock.calls).toEqual([
    ['session', 'u21'],
    ['session', 'a48'],
  ]);
});

// @vitest-environment jsdom

import ChatWidget from '@/pages/components/chat/ChatWidget';
import { useUserContext } from '@/pages/lib/UserContext';
import { screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from './helpers/renderWithProviders';

vi.mock('next/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/pages/lib/UserContext', () => ({ useUserContext: vi.fn() }));

const renderAs = (grade: string | null) => {
  vi.mocked(useUserContext).mockReturnValue({
    user: grade ? { id: 'u', grade } : undefined,
  } as never);
  return renderWithProviders(createElement(ChatWidget));
};

describe('ChatWidget', () => {
  it('shows the bubble to customers and guests', () => {
    renderAs('FREE');
    expect(screen.getByLabelText('chat')).toBeTruthy();
  });
  it('shows the bubble to guests', () => {
    renderAs(null);
    expect(screen.getByLabelText('chat')).toBeTruthy();
  });
  it.each(['ADMIN', 'SUPERUSER'])('hides the bubble for %s', (grade) => {
    renderAs(grade);
    expect(screen.queryByLabelText('chat')).toBeNull();
  });
});

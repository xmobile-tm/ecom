import { describe, expect, it } from 'vitest';

import { chatPath } from '@/lib/chatLinks';

describe('chatPath', () => {
  it('sends staff to the admin chat page', () => {
    expect(chatPath('abc', true)).toBe('/admin/chat?session=abc');
  });
  it('sends customers to the customer chat page', () => {
    expect(chatPath('abc', false)).toBe('/chat?sessionId=abc');
  });
});

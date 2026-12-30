import { describe, expect, it } from 'vitest';

import { mentionedUserIds, splitMentions } from '@/lib/chatMentions';
import {
  forwardedFromSessionId,
  forwardTempId,
  isReservedTempId,
} from '@/lib/forwardedMessage';
import {
  isStaffDmSession,
  isStaffOnlySession,
  staffDmSessionId,
} from '@/lib/staffDirectChat';
import { STAFF_GROUP_SESSION_ID } from '@/lib/staffGroupChat';

const people = [
  { id: '1', name: 'Aman' },
  { id: '2', name: 'Aman Admin' },
  { id: '3', name: 'Gülşat (ofis)' },
  { id: '4', name: 'Мерген' },
  { id: '5', name: 'Мерген' },
];

describe('mentions', () => {
  it('prefers the longest name and keeps the text intact', () => {
    const text = 'hey @Aman Admin, ask @Aman';
    const parts = splitMentions(text, people);
    expect(parts.map((p) => p.text).join('')).toBe(text);
    expect(parts.filter((p) => p.userIds).map((p) => p.userIds)).toEqual([
      ['2'],
      ['1'],
    ]);
  });

  it.each([
    ['mail@Aman', []],
    ['@Amanda', []],
    ['@Мергенов', []],
    ['@Мерген!', ['4', '5']],
    ['(@Gülşat (ofis))', ['3']],
    ['@Aman @Мерген', ['1', '4', '5']],
    ['no one', []],
  ])('%s', (text, ids) => {
    expect(Array.from(mentionedUserIds(text, people))).toEqual(ids);
  });
});

describe('chat markers', () => {
  it('gives a pair the same private chat id whoever opens it', () => {
    const id = staffDmSessionId('b', 'a');
    expect(id).toBe(staffDmSessionId('a', 'b'));
    expect(isStaffDmSession(id)).toBe(true);
    expect(isStaffOnlySession(STAFF_GROUP_SESSION_ID)).toBe(true);
    expect(isStaffOnlySession('customer-chat')).toBe(false);
  });

  it('reads the source chat of a forward, but not from a customer', () => {
    const tempId = forwardTempId('chat-1', 'x');
    expect(isReservedTempId(tempId)).toBe(true);
    expect(forwardedFromSessionId({ tempId, senderRole: 'ADMIN' })).toBe(
      'chat-1',
    );
    expect(forwardedFromSessionId({ tempId, senderRole: 'FREE' })).toBeNull();
    expect(isReservedTempId('3f0c')).toBe(false);
  });
});

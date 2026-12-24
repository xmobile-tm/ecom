import { describe, expect, it } from 'vitest';

import {
  groupAlerts,
  isAlert,
  redact,
  renderAlerts,
  splitMessage,
  toSlack,
  windowStart,
} from '../../../scripts/alerts-report/format.mjs';

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-24T15:07:00Z');

describe('windowStart', () => {
  it('starts at the last successful run', () => {
    expect(windowStart(NOW, '2026-12-22T15:10:00Z', undefined)).toBe(
      Date.parse('2026-12-22T15:10:00Z'),
    );
  });

  it('covers 24 hours when no run succeeded yet', () => {
    expect(windowStart(NOW, '', undefined)).toBe(NOW - 24 * HOUR);
  });

  it('never goes back more than 7 days', () => {
    expect(windowStart(NOW, '2026-10-01T00:00:00Z', undefined)).toBe(
      NOW - 7 * 24 * HOUR,
    );
    expect(windowStart(NOW, '', 9999)).toBe(NOW - 7 * 24 * HOUR);
  });

  it('prefers the hours typed into a manual run', () => {
    expect(windowStart(NOW, '2026-12-22T15:10:00Z', 3)).toBe(NOW - 3 * HOUR);
  });
});

describe('redact', () => {
  it('removes emails, Turkmen phone numbers and JWTs', () => {
    expect(
      redact('a.b+c@mail.com +99361234567 +993 61 23-45-67 eyJhb.eyJz.sig_1'),
    ).toBe('[email] [phone] [phone] [token]');
  });

  it('keeps ids, timestamps and code locations', () => {
    const text = 'order 1766588820123 at src/lib/fcm/fcmService.ts:120:15';
    expect(redact(text)).toBe(text);
  });
});

describe('isAlert', () => {
  it('keeps webhook posts and drops joins, empty and own messages', () => {
    expect(
      isAlert({ subtype: 'bot_message', bot_id: 'B1', text: 'x' }, 'B9'),
    ).toBe(true);
    expect(isAlert({ subtype: 'channel_join', text: 'joined' }, 'B9')).toBe(
      false,
    );
    expect(isAlert({ bot_id: 'B9', text: 'report' }, 'B9')).toBe(false);
    expect(isAlert({ text: '' }, 'B9')).toBe(false);
  });

  it('reads alerts that only have attachments', () => {
    expect(isAlert({ attachments: [{ text: 'down' }] }, 'B9')).toBe(true);
  });
});

describe('groupAlerts and renderAlerts', () => {
  it('counts repeats and shows Ashgabat time', () => {
    const at = (iso: string) => String(Date.parse(iso) / 1000);
    const groups = groupAlerts([
      { text: 'rare', ts: at('2026-12-24T10:00:00Z') },
      { text: 'a &lt;b&gt;', ts: at('2026-12-24T12:00:00Z') },
      { text: 'a &lt;b&gt;', ts: at('2026-12-24T09:00:00Z') },
    ]);
    expect(groups.map(({ text, count }) => [text, count])).toEqual([
      ['a <b>', 2],
      ['rare', 1],
    ]);
    expect(renderAlerts(groups)).toContain(
      'alert 1 (2 times, 24 Dec 14:00 to 24 Dec 17:00)',
    );
  });

  it('says how many alerts did not fit', () => {
    const groups = Array.from({ length: 100 }, (_, i) => ({
      text: `${i} ${'x'.repeat(5000)}`,
      count: 1,
      first: NOW,
      last: NOW,
    }));
    const text = renderAlerts(groups);
    expect(text.length).toBeLessThan(151_000);
    expect(text).toMatch(/\d+ more distinct alerts did not fit/);
  });
});

describe('toSlack', () => {
  const convert = (text: string) => toSlack(text, 'https://gh/o/r', 'abc');

  it('cannot ping the channel or hide a link', () => {
    expect(convert('<!channel> <https://evil.test|Fix>')).toBe(
      '&lt;!channel&gt; &lt;https://evil.test|Fix&gt;',
    );
  });

  it('links code locations, dynamic routes included', () => {
    expect(convert('see `src/pages/product/[slug].page.tsx:12-20`')).toBe(
      'see <https://gh/o/r/blob/abc/src/pages/product/%5Bslug%5D.page.tsx#L12|src/pages/product/[slug].page.tsx:12>',
    );
  });

  it('turns Markdown bold and headings into Slack bold', () => {
    expect(convert('## Title\n**bold**')).toBe('*Title*\n*bold*');
  });
});

describe('splitMessage', () => {
  it('splits on lines and loses nothing', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    const parts = splitMessage(lines.join('\n'), 60);
    expect(parts.every((part) => part.length <= 60)).toBe(true);
    expect(parts.join('\n')).toBe(lines.join('\n'));
  });

  it('cuts a single line that is too long', () => {
    expect(splitMessage('x'.repeat(25), 10)).toEqual([
      'x'.repeat(10),
      'x'.repeat(10),
      'x'.repeat(5),
    ]);
  });
});

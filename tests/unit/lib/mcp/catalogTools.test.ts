import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/dbClient', () => ({ default: {} }));

describe('MCP catalog tools: text in five languages', () => {
  it('reads a stored locale map, and old plain text as every language', async () => {
    const { parseLocaleText } = await import('@/lib/mcp/catalogTools');
    expect(
      parseLocaleText(JSON.stringify({ en: 'Phone', ru: 'Телефон', tk: '' })),
    ).toEqual({ en: 'Phone', ru: 'Телефон' });
    const every = (text: string) => ({
      en: text,
      ru: text,
      tk: text,
      tr: text,
      ch: text,
    });
    expect(parseLocaleText('Plain old name')).toEqual(every('Plain old name'));
    expect(parseLocaleText('123')).toEqual(every('123'));
    expect(parseLocaleText(null)).toEqual({});
  });

  it('keeps what the other languages showed when one of a plain-text name changes', async () => {
    const { mergeLocaleText, parseLocaleText } = await import(
      '@/lib/mcp/catalogTools'
    );
    const merged = mergeLocaleText(parseLocaleText('Galaxy S24'), {
      ru: 'Галакси',
    });
    expect(merged).toMatchObject({ ru: 'Галакси', tk: 'Galaxy S24' });
    expect(merged.ch).toBe('Galaxy S24');
  });

  it('changes only the languages given, and removes the ones given empty', async () => {
    const { mergeLocaleText } = await import('@/lib/mcp/catalogTools');
    expect(
      mergeLocaleText(
        { en: 'Phone', ru: 'Телефон' },
        { ru: '', tk: 'Telefon' },
      ),
    ).toEqual({ en: 'Phone', tk: 'Telefon' });
  });

  it('stores languages in the order the admin form writes them', async () => {
    const { storedLocaleText } = await import('@/lib/mcp/catalogTools');
    expect(
      storedLocaleText({ en: 'Phone', tk: 'Telefon', ch: 'Telefon' }),
    ).toBe('{"tk":"Telefon","ch":"Telefon","en":"Phone"}');
  });
});

describe('MCP tools: a server fault', () => {
  const ctx = {
    principal: { userId: 'u1' },
    origin: 'https://xmobile.test',
    res: { revalidate: vi.fn() },
  } as never;

  it('says nothing changed only for a tool that changes nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { callTool } = await import('@/lib/mcp/tools');
    // The mocked database has no tables, so both tools fail at their first read.
    const read = await callTool(ctx, 'list_brands', {});
    expect(read.isError).toBe(true);
    expect(read.content[0]).toMatchObject({
      text: 'The xmobile server hit an error. Nothing was changed.',
    });
    const write = await callTool(ctx, 'delete_price', { priceId: 'p1' });
    expect(write.isError).toBe(true);
    expect(write.content[0]).toMatchObject({
      text: expect.stringContaining('may or may not have been saved'),
    });
  });
});

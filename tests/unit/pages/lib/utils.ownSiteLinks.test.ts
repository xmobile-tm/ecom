import { linkify, ownSitePath } from '@/pages/lib/utils';
import { isValidElement, ReactElement } from 'react';
import { describe, expect, it } from 'vitest';

describe('ownSitePath', () => {
  it.each([
    ['https://xmobile.com.tm/chat?sessionId=1', '/chat?sessionId=1'],
    ['https://www.xmobile.com.tm/ru/product/a', '/ru/product/a'],
    ['https://xmobiletm.com/orders/5', '/orders/5'],
    ['https://WWW.XMOBILETM.COM/sale#top', '/sale#top'],
    ['https://xmobile.com.tm', '/'],
    ['https://xmobile.com.tm/', '/'],
    ['https://xmobile.com.tm?x=1', '/?x=1'],
    ['http://xmobile.com.tm/a', '/a'],
  ])('turns %s into %s', (url, path) => {
    expect(ownSitePath(url)).toBe(path);
  });

  it.each([
    'https://xmobile.com.tm.evil.example/x',
    'https://evil.example/https://xmobile.com.tm/',
    'https://notxmobiletm.com/',
    'https://dev.xmobile.com.tm/x',
    '/chat',
    'xmobile.com.tm/chat',
    '',
  ])('leaves %s alone', (url) => {
    expect(ownSitePath(url)).toBeNull();
  });

  it('never returns a path that leaves the site', () => {
    expect(ownSitePath('https://xmobile.com.tm//evil.example/x')).toBe(
      '/evil.example/x',
    );
    expect(ownSitePath('https://xmobiletm.com/\\evil.example')).toBe(
      '/evil.example',
    );
  });
});

describe('linkify', () => {
  const links = (text: string) =>
    linkify(text)
      .filter(
        (node): node is ReactElement<{ href: string; children: string }> =>
          isValidElement(node) && node.type === 'a',
      )
      .map((node) => [node.props.href, node.props.children]);

  it('links both of our addresses, opening them on the current host', () => {
    expect(
      links(
        'see https://xmobile.com.tm/ru/product/a and https://xmobiletm.com/sale',
      ),
    ).toEqual([
      ['/ru/product/a', 'https://xmobile.com.tm/ru/product/a'],
      ['/sale', 'https://xmobiletm.com/sale'],
    ]);
  });

  it('leaves other sites as text', () => {
    expect(links('https://google.com https://xmobile.com.tm.evil.x/')).toEqual(
      [],
    );
  });

  it('keeps the text, spaces included', () => {
    const text = 'a  https://xmobile.com.tm/x\nb';
    const rendered = linkify(text)
      .map((node) =>
        isValidElement<{ children?: string }>(node)
          ? node.props.children ?? ''
          : String(node),
      )
      .join('');
    expect(rendered).toBe(text);
  });
});

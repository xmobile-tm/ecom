import {
  bridgeGuardJs,
  makeBridgeCode,
  openBridgeMessage,
} from '../src/lib/bridgeGuard';
import { DEV_ORIGINS, PRODUCTION_ORIGINS } from '../src/lib/origins';

type FakePage = {
  sent: string[];
  rn: { postMessage: (data: string) => void; __xmobileGuard?: boolean };
};

/** Runs the guard script in a stand-in for a WKWebView page at `href`. */
function runGuard(script: string, href: string, page?: FakePage): FakePage {
  const [, protocol, host] = /^(https?:)\/\/([^/]+)/.exec(href) ?? [];
  const sent = page?.sent ?? [];
  const send = { postMessage: (data: string) => sent.push(data) };
  const rn = page?.rn ?? {
    postMessage: (data: string) => send.postMessage(String(data)),
  };
  const window = {
    ReactNativeWebView: rn,
    webkit: { messageHandlers: { ReactNativeWebView: send } },
  };
  const location = { host, protocol };
  // eslint-disable-next-line no-new-func
  new Function('window', 'location', script)(window, location);
  return { sent, rn };
}

describe('makeBridgeCode', () => {
  it('is 32 hex digits inside a fixed frame', () => {
    expect(makeBridgeCode()).toMatch(/^xmb:[0-9a-f]{32}:$/);
    expect(makeBridgeCode(() => 0.999999)).toBe(`xmb:${'f'.repeat(32)}:`);
  });

  it('uses crypto.getRandomValues when present', () => {
    const { crypto } = globalThis as unknown as {
      crypto: { getRandomValues: (bytes: Uint8Array) => Uint8Array };
    };
    const spy = jest.spyOn(crypto, 'getRandomValues');
    makeBridgeCode();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('differs between runs', () => {
    expect(makeBridgeCode()).not.toBe(makeBridgeCode());
  });
});

describe('openBridgeMessage', () => {
  const code = 'xmb:00112233445566778899aabbccddeeff:';

  it('strips the code', () => {
    expect(openBridgeMessage(`${code}{"type":"LOGOUT"}`, code)).toBe(
      '{"type":"LOGOUT"}',
    );
  });

  it('drops a message without it', () => {
    expect(openBridgeMessage('{"type":"LOGOUT"}', code)).toBeNull();
    expect(openBridgeMessage(`xmb:0:{"type":"LOGOUT"}`, code)).toBeNull();
  });

  it('passes everything when there is no code', () => {
    expect(openBridgeMessage('{"type":"LOGOUT"}', null)).toBe(
      '{"type":"LOGOUT"}',
    );
  });
});

describe('bridgeGuardJs', () => {
  const code = makeBridgeCode();
  const script = bridgeGuardJs(code, PRODUCTION_ORIGINS);

  it('adds the code on our pages', () => {
    for (const href of [
      'https://xmobile.com.tm/product/a',
      'https://www.xmobile.com.tm/',
      'https://xmobiletm.com/cart',
    ]) {
      const page = runGuard(script, href);
      page.rn.postMessage('{"type":"LOGOUT"}');
      expect(page.sent).toEqual([`${code}{"type":"LOGOUT"}`]);
    }
  });

  it('leaves outside pages without it', () => {
    for (const href of [
      'https://evil.example/',
      'https://xmobile.com.tm.evil.example/',
      'http://xmobile.com.tm:8080/',
      'http://xmobile.com.tm/',
    ]) {
      const page = runGuard(script, href);
      page.rn.postMessage('{"type":"LOGOUT"}');
      expect(page.sent).toEqual(['{"type":"LOGOUT"}']);
      expect(openBridgeMessage(page.sent[0], code)).toBeNull();
    }
  });

  it('wraps only once when injected again', () => {
    const page = runGuard(script, 'https://xmobile.com.tm/');
    runGuard(script, 'https://xmobile.com.tm/', page);
    page.rn.postMessage('x');
    expect(page.sent).toEqual([`${code}x`]);
  });

  it('matches dev origins by port', () => {
    const dev = bridgeGuardJs(code, DEV_ORIGINS);
    const ours = runGuard(dev, 'http://localhost:3003/');
    ours.rn.postMessage('x');
    expect(ours.sent).toEqual([`${code}x`]);
    const other = runGuard(dev, 'http://localhost:4000/');
    other.rn.postMessage('x');
    expect(other.sent).toEqual(['x']);
  });
});

import { createLoadRetryController } from '../src/lib/loadRetry';
import {
  RENDERER_GONE_ERROR as GONE,
  type WebViewErrorDetail,
} from '../src/lib/webviewErrors';

function setup() {
  const reload = jest.fn();
  const errors: (WebViewErrorDetail | null)[] = [];
  const controller = createLoadRetryController(
    {
      reload,
      setRetrying: jest.fn(),
      setError: detail => errors.push(detail),
    },
    { deadlineMs: 1000, baseDelayMs: 100 },
  );
  return { controller, reload, errors };
}

describe('LoadRetryController.stop', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps its error over a load deadline that was armed', () => {
    const { controller, errors } = setup();
    controller.handleLoadStart();
    controller.stop(GONE);
    jest.advanceTimersByTime(5000);
    expect(errors[errors.length - 1]).toBe(GONE);
  });

  it('cancels a pending automatic retry', () => {
    const { controller, reload } = setup();
    controller.handleError({ code: -2, description: 'host lookup' });
    controller.stop(GONE);
    jest.advanceTimersByTime(5000);
    expect(reload).not.toHaveBeenCalled();
  });

  it('is not cleared by a load that finished just before', () => {
    const { controller, errors } = setup();
    controller.handleLoadEnd();
    controller.stop(GONE);
    jest.runAllTimers();
    expect(errors[errors.length - 1]).toBe(GONE);
  });

  it('ignores later load starts until retry()', () => {
    const { controller, reload, errors } = setup();
    controller.stop(GONE);
    controller.handleLoadStart();
    jest.advanceTimersByTime(5000);
    expect(errors[errors.length - 1]).toBe(GONE);
    controller.retry();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

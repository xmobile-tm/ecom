import { isHigherVersion } from '@/lib/appVersion';
import { describe, expect, it } from 'vitest';

describe('isHigherVersion', () => {
  it.each([
    ['5.0.0', '1.0.0', true],
    ['1.10.0', '1.9.0', true],
    ['1.0.1', '1.0.0', true],
    ['1.0.0', '1.0.0', false],
    ['01.0.0', '1.0.0', false],
    ['1.9.9', '2.0.0', false],
  ])('%s higher than %s: %s', (a, b, expected) => {
    expect(isHigherVersion(a, b)).toBe(expected);
  });
});

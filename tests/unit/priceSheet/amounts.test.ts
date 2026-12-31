import { describe, expect, it } from 'vitest';

import {
  parseAmountInput,
  parseBulkOp,
} from '@/pages/admin/prices/sheet/amounts';

describe('parseAmountInput', () => {
  it('returns null for empty or whitespace-only input', () => {
    expect(parseAmountInput('')).toBeNull();
    expect(parseAmountInput('   ')).toBeNull();
    expect(parseAmountInput('\u00A0\u202F')).toBeNull();
  });

  it('parses plain numbers with spaces, commas, and dots', () => {
    expect(parseAmountInput('1200')).toBe(1200);
    expect(parseAmountInput('1,200')).toBe(1200);
    expect(parseAmountInput('1 200')).toBe(1200);
    expect(parseAmountInput('1\u00A0200')).toBe(1200);
    expect(parseAmountInput('1\u202F200\u202F000')).toBe(1200000);
    expect(parseAmountInput('12.5')).toBe(12.5);
    expect(parseAmountInput('12,5')).toBe(12.5);
    expect(parseAmountInput('12,50')).toBe(12.5);
    expect(parseAmountInput('1,200.50')).toBe(1200.5);
    expect(parseAmountInput('1.200,50')).toBe(1200.5);
    expect(parseAmountInput('1 200,50')).toBe(1200.5);
    expect(parseAmountInput('12.345')).toBe(12.35);
    expect(parseAmountInput('0,500')).toBe(0.5);
    expect(parseAmountInput('1,200,000')).toBe(1200000);
    expect(parseAmountInput('1.200.000')).toBe(1200000);
  });

  it('evaluates = expressions with arithmetic, parens, unary minus, decimals, and percent', () => {
    expect(parseAmountInput('=100+5%')).toBe(105);
    expect(parseAmountInput('=100-5%')).toBe(95);
    expect(parseAmountInput('=200*10%')).toBe(20);
    expect(parseAmountInput('=200/50%')).toBe(400);
    expect(parseAmountInput('=(10+20)*3/2')).toBe(45);
    expect(parseAmountInput('=-5+12,5')).toBe(7.5);
    expect(parseAmountInput('=-(10+2.5)')).toBe(-12.5);
    expect(parseAmountInput('=10/3')).toBe(3.33);
    expect(parseAmountInput('= 100 + 200 * 10% ')).toBe(120);
    expect(parseAmountInput('=50%')).toBe(0.5);
    expect(parseAmountInput('=1,200+50')).toBe(1250);
    expect(parseAmountInput('=12,5*2')).toBe(25);
    expect(parseAmountInput('=1,200.50+10')).toBe(1210.5);
    expect(parseAmountInput('=1.200,50+10')).toBe(1210.5);
    expect(parseAmountInput('=1 200 + 50')).toBe(1250);
    expect(parseAmountInput('=(1,200+800)/2')).toBe(1000);
    expect(parseAmountInput('=1,23,456+1')).toBeUndefined();
  });

  it('rejects division by zero, junk, and absurdly long inputs', () => {
    expect(parseAmountInput('=10/0')).toBeUndefined();
    expect(parseAmountInput('=10/(5-5)')).toBeUndefined();
    expect(parseAmountInput('=')).toBeUndefined();
    expect(parseAmountInput('=(1+2')).toBeUndefined();
    expect(parseAmountInput('=1+2)')).toBeUndefined();
    expect(parseAmountInput('=1++*2')).toBeUndefined();
    expect(parseAmountInput('abc')).toBeUndefined();
    expect(parseAmountInput('12 34')).toBeUndefined();
    expect(parseAmountInput('1,23,456')).toBeUndefined();
    expect(parseAmountInput('1.2.3')).toBeUndefined();
    expect(parseAmountInput('1'.repeat(201))).toBeUndefined();
  });
});

describe('parseBulkOp', () => {
  it('applies percentage, arithmetic, and set operations with decimal comma support', () => {
    expect(parseBulkOp('+5%')!(100)).toBe(105);
    expect(parseBulkOp('-5%')!(100)).toBe(95);
    expect(parseBulkOp('+2,5%')!(200)).toBe(205);
    expect(parseBulkOp('+10')!(100)).toBe(110);
    expect(parseBulkOp('-10')!(100)).toBe(90);
    expect(parseBulkOp('*1.1')!(100)).toBe(110);
    expect(parseBulkOp('*1,1')!(100)).toBe(110);
    expect(parseBulkOp('/2')!(101)).toBe(50.5);
    expect(parseBulkOp('/3')!(10)).toBe(3.33);
    expect(parseBulkOp('=250')!(999)).toBe(250);
    expect(parseBulkOp('=250.555')!(0)).toBe(250.56);
    expect(parseBulkOp('=250,555')!(0)).toBe(250555);
    expect(parseBulkOp('+1,000')!(100)).toBe(1100);
    expect(parseBulkOp('-1,500')!(2000)).toBe(500);
    expect(parseBulkOp('+1 200,50')!(100)).toBe(1300.5);
    expect(parseBulkOp('+1,23,456')).toBeNull();
  });

  it('returns null for invalid operations', () => {
    expect(parseBulkOp('')).toBeNull();
    expect(parseBulkOp('250')).toBeNull();
    expect(parseBulkOp('/0')).toBeNull();
    expect(parseBulkOp('*10%')).toBeNull();
    expect(parseBulkOp('=10%')).toBeNull();
    expect(parseBulkOp('+abc')).toBeNull();
    expect(parseBulkOp(`+${'1'.repeat(201)}`)).toBeNull();
  });
});

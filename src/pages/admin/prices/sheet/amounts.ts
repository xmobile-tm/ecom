const MAX_INPUT_LENGTH = 200;

const SPACE_GROUP_RE = /^\d{1,3}(?:[ \u00A0\u202F]\d{3})+$/;
const COMMA_GROUP_RE = /^\d{1,3}(?:,\d{3})+$/;
const DOT_GROUP_RE = /^\d{1,3}(?:\.\d{3})+$/;

function round2(n: number): number {
  const scaled = Math.abs(n) < 1e12 ? Number((n * 100).toFixed(6)) : n * 100;
  const rounded = Math.round(scaled) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function parsePlainNumberRaw(input: string): number | undefined {
  let sign = 1;
  let body = input;
  if (body.startsWith('-')) {
    sign = -1;
    body = body.slice(1);
  } else if (body.startsWith('+')) {
    body = body.slice(1);
  }
  if (body === '') return undefined;

  const hasSpace = /[ \u00A0\u202F]/.test(body);
  const hasComma = body.includes(',');
  const hasDot = body.includes('.');

  // If spaces are used as thousands separators, strip them only from a valid
  // integer prefix so junk like "12 34" or "12. 5" is rejected.
  if (hasSpace) {
    if (hasComma && hasDot) return undefined;
    let sep: ',' | '.' | null = null;
    if (hasComma) {
      sep = ',';
    } else if (hasDot) {
      sep = '.';
    }
    if (sep == null) {
      if (!SPACE_GROUP_RE.test(body)) return undefined;
      body = body.replace(/[ \u00A0\u202F]/g, '');
    } else {
      const idx = body.indexOf(sep);
      if (body.indexOf(sep, idx + 1) !== -1) return undefined;
      const intPart = body.slice(0, idx);
      const fracPart = body.slice(idx + 1);
      if (!SPACE_GROUP_RE.test(intPart) || !/^\d+$/.test(fracPart)) {
        return undefined;
      }
      const value = Number(
        `${intPart.replace(/[ \u00A0\u202F]/g, '')}.${fracPart}`,
      );
      return Number.isFinite(value) ? sign * value : undefined;
    }
  }

  let normalized: string;

  if (hasComma && hasDot) {
    const lastComma = body.lastIndexOf(',');
    const lastDot = body.lastIndexOf('.');
    if (lastDot > lastComma) {
      // e.g. 1,200.50
      if (body.indexOf('.') !== lastDot) return undefined;
      const intPart = body.slice(0, lastDot);
      const fracPart = body.slice(lastDot + 1);
      if (!COMMA_GROUP_RE.test(intPart) || !/^\d+$/.test(fracPart)) {
        return undefined;
      }
      normalized = `${intPart.replace(/,/g, '')}.${fracPart}`;
    } else {
      // e.g. 1.200,50
      if (body.indexOf(',') !== lastComma) return undefined;
      const intPart = body.slice(0, lastComma);
      const fracPart = body.slice(lastComma + 1);
      if (!DOT_GROUP_RE.test(intPart) || !/^\d+$/.test(fracPart)) {
        return undefined;
      }
      normalized = `${intPart.replace(/\./g, '')}.${fracPart}`;
    }
  } else if (hasComma) {
    const firstComma = body.indexOf(',');
    const lastComma = body.lastIndexOf(',');
    if (firstComma !== lastComma) {
      if (!COMMA_GROUP_RE.test(body)) return undefined;
      normalized = body.replace(/,/g, '');
    } else {
      const intPart = body.slice(0, firstComma);
      const fracPart = body.slice(firstComma + 1);
      if (!/^\d*$/.test(intPart) || !/^\d+$/.test(fracPart)) {
        return undefined;
      }
      // Comma followed by 3 digits groups thousands; otherwise decimal comma.
      if (fracPart.length === 3 && /^[1-9]\d{0,2}$/.test(intPart)) {
        normalized = `${intPart}${fracPart}`;
      } else {
        normalized = `${intPart || '0'}.${fracPart}`;
      }
    }
  } else if (hasDot) {
    const firstDot = body.indexOf('.');
    const lastDot = body.lastIndexOf('.');
    if (firstDot !== lastDot) {
      if (!DOT_GROUP_RE.test(body)) return undefined;
      normalized = body.replace(/\./g, '');
    } else {
      const intPart = body.slice(0, firstDot);
      const fracPart = body.slice(firstDot + 1);
      if (!/^\d*$/.test(intPart) || !/^\d+$/.test(fracPart)) {
        return undefined;
      }
      normalized = `${intPart || '0'}.${fracPart}`;
    }
  } else {
    if (!/^\d+$/.test(body)) return undefined;
    normalized = body;
  }

  const value = Number(normalized);
  return Number.isFinite(value) ? sign * value : undefined;
}

function parsePlainNumber(input: string): number | undefined {
  const value = parsePlainNumberRaw(input);
  return value === undefined ? undefined : round2(value);
}

interface ExprValue {
  value: number;
  isPercent: boolean;
}

function evalExpression(source: string): number | undefined {
  let pos = 0;
  let failed = false;

  const skipSpaces = () => {
    while (pos < source.length) {
      const ch = source[pos];
      if (ch === ' ' || ch === '\t' || ch === '\u00A0' || ch === '\u202F') {
        pos += 1;
      } else {
        break;
      }
    }
  };

  const toNumber = (v: ExprValue): number =>
    v.isPercent ? v.value / 100 : v.value;

  const parsePrimary = (): ExprValue => {
    skipSpaces();
    if (pos >= source.length) {
      failed = true;
      return { value: 0, isPercent: false };
    }

    let val: number;
    if (source[pos] === '(') {
      pos += 1;
      // eslint-disable-next-line no-use-before-define
      const inner = parseExpr();
      skipSpaces();
      if (source[pos] !== ')') {
        failed = true;
        return { value: 0, isPercent: false };
      }
      pos += 1;
      val = toNumber(inner);
    } else {
      const start = pos;
      while (pos < source.length) {
        const ch = source[pos];
        if (
          (ch >= '0' && ch <= '9') ||
          ch === '.' ||
          ch === ',' ||
          ch === ' ' ||
          ch === '\u00A0' ||
          ch === '\u202F'
        ) {
          pos += 1;
        } else {
          break;
        }
      }
      // Backtrack over trailing spaces so operators and '%' follow cleanly.
      while (pos > start) {
        const prev = source[pos - 1];
        if (prev === ' ' || prev === '\u00A0' || prev === '\u202F') {
          pos -= 1;
        } else {
          break;
        }
      }
      const rawToken = source.slice(start, pos);
      const parsed =
        rawToken === '' ? undefined : parsePlainNumberRaw(rawToken);
      if (parsed === undefined) {
        failed = true;
        return { value: 0, isPercent: false };
      }
      val = parsed;
    }

    skipSpaces();
    let isPercent = false;
    if (source[pos] === '%') {
      isPercent = true;
      pos += 1;
    }

    return { value: val, isPercent };
  };

  const parseUnary = (): ExprValue => {
    skipSpaces();
    if (source[pos] === '-') {
      pos += 1;
      const operand = parseUnary();
      return { value: -operand.value, isPercent: operand.isPercent };
    }
    if (source[pos] === '+') {
      pos += 1;
      return parseUnary();
    }
    return parsePrimary();
  };

  const parseTerm = (): ExprValue => {
    let left = parseUnary();
    while (!failed) {
      skipSpaces();
      const op = source[pos];
      if (op !== '*' && op !== '/') break;
      pos += 1;
      const right = parseUnary();
      if (failed) break;
      const a = toNumber(left);
      const b = toNumber(right);
      if (op === '*') {
        left = { value: a * b, isPercent: false };
      } else {
        if (b === 0) {
          failed = true;
          return { value: 0, isPercent: false };
        }
        left = { value: a / b, isPercent: false };
      }
    }
    return left;
  };

  const parseExpr = (): ExprValue => {
    let left = parseTerm();
    while (!failed) {
      skipSpaces();
      const op = source[pos];
      if (op !== '+' && op !== '-') break;
      pos += 1;
      const right = parseTerm();
      if (failed) break;
      const base = toNumber(left);
      const delta = right.isPercent ? base * (right.value / 100) : right.value;
      left = {
        value: op === '+' ? base + delta : base - delta,
        isPercent: false,
      };
    }
    return left;
  };

  const result = parseExpr();
  skipSpaces();
  if (failed || pos !== source.length) return undefined;

  const finalValue = toNumber(result);
  if (!Number.isFinite(finalValue)) return undefined;
  return round2(finalValue);
}

export function parseAmountInput(raw: string): number | null | undefined {
  if (raw.length > MAX_INPUT_LENGTH) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (trimmed.startsWith('=')) {
    return evalExpression(trimmed.slice(1));
  }
  return parsePlainNumber(trimmed);
}

export function parseBulkOp(raw: string): ((value: number) => number) | null {
  if (raw.length > MAX_INPUT_LENGTH) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 2) return null;

  const op = trimmed[0];
  if (op !== '+' && op !== '-' && op !== '*' && op !== '/' && op !== '=') {
    return null;
  }

  let rest = trimmed.slice(1).trim();
  const isPercent = rest.endsWith('%');
  if (isPercent) {
    if (op !== '+' && op !== '-') return null;
    rest = rest.slice(0, -1).trim();
  }

  if (rest === '' || rest.startsWith('+') || rest.startsWith('-')) return null;
  const operand = parsePlainNumberRaw(rest);
  if (operand === undefined) return null;

  if (op === '/') {
    if (operand === 0) return null;
    return (value: number) => round2(value / operand);
  }
  if (op === '*') {
    return (value: number) => round2(value * operand);
  }
  if (op === '=') {
    const target = round2(operand);
    return () => target;
  }
  if (op === '+') {
    return isPercent
      ? (value: number) => round2(value * (1 + operand / 100))
      : (value: number) => round2(value + operand);
  }
  return isPercent
    ? (value: number) => round2(value * (1 - operand / 100))
    : (value: number) => round2(value - operand);
}

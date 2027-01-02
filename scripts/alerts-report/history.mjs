/**
 * Alert counts per day, so trends are counted by code and not guessed by
 * Claude. `history.tsv` in the journal repository holds one line per day and
 * kind of alert: date, count, signature.
 */

const MAX_SIGNATURE_CHARS = 160;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Turkmenistan has no daylight saving time. */
const ASHGABAT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function ashgabatDate(ms) {
  return new Date(ms + ASHGABAT_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * The same text for the same kind of alert: ids, times and counters are
 * replaced. HTTP 4xx/5xx codes stay, since they tell two problems apart.
 */
export function signature(text) {
  return text
    .replace(/^:\w+:\s*/, '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '#')
    .replace(/\bc[a-z0-9]{20,}\b/g, '#')
    .replace(/\b(?=[a-f]*\d)[0-9a-f]{12,}\b/gi, '#')
    .replace(/\b(?![45]\d\d\b)\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SIGNATURE_CHARS)
    .trim();
}

/** `alerts` are `{ text, at }`; returns history rows, one per day and kind. */
export function toHistory(alerts) {
  const rows = new Map();
  alerts.forEach(({ text, at }) => {
    const date = ashgabatDate(at);
    const kind = signature(text);
    const key = `${date}\t${kind}`;
    const row = rows.get(key) ?? { date, count: 0, kind };
    row.count += 1;
    rows.set(key, row);
  });
  return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function formatHistory(rows) {
  return rows
    .map(({ date, count, kind }) => `${date}\t${count}\t${kind}\n`)
    .join('');
}

export function parseHistory(tsv) {
  return tsv
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [date, count, ...kind] = line.split('\t');
      return { date, count: Number(count), kind: kind.join('\t') };
    });
}

function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** One line per kind of alert in this report, with what came before it. */
export function renderTrends(past, current, today) {
  const kinds = [...new Set(current.map((row) => row.kind))];
  const sum = (rows) => rows.reduce((total, row) => total + row.count, 0);
  const days = (rows) => new Set(rows.map((row) => row.date)).size;

  return kinds
    .map((kind) => ({
      kind,
      now: sum(current.filter((row) => row.kind === kind)),
      before: past.filter((row) => row.kind === kind),
    }))
    .sort((a, b) => b.now - a.now)
    .map(({ kind, now, before }) => {
      if (before.length === 0)
        return `- ${now} now, never seen before: ${kind}`;
      const within = (n) =>
        before.filter((row) => daysBetween(row.date, today) <= n);
      const dates = before.map((row) => row.date).sort();
      const week = within(7);
      const month = within(30);
      return `- ${now} now; before that ${sum(week)} on ${days(week)} of the last 7 days, ${sum(month)} on ${days(month)} of the last 30, first ${dates[0]}, last ${dates[dates.length - 1]}: ${kind}`;
    })
    .join('\n');
}

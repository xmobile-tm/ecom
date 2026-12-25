/** Pure text helpers for the daily alerts report (see report.mjs). */

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_WINDOW_MS = 24 * HOUR_MS;
const MAX_WINDOW_MS = 7 * 24 * HOUR_MS;

const MAX_ALERT_CHARS = 3000;
const MAX_TOTAL_CHARS = 150_000;
/** Slack's own advice for one message is up to 4,000 characters. */
const MAX_MESSAGE_CHARS = 3800;

/**
 * Where the report starts: the last successful run, so a day GitHub skipped or
 * a run that failed is picked up by the next one. Capped so a long outage of
 * the report itself can't produce an endless backlog.
 */
export function windowStart(nowMs, lastSuccessIso, hours) {
  if (hours) return nowMs - Math.min(hours * HOUR_MS, MAX_WINDOW_MS);
  const last = lastSuccessIso ? Date.parse(lastSuccessIso) : NaN;
  if (Number.isNaN(last)) return nowMs - DEFAULT_WINDOW_MS;
  return Math.max(last, nowMs - MAX_WINDOW_MS);
}

export function formatAshgabat(ms) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ashgabat',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(ms);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('day')} ${get('month')} ${get('hour')}:${get('minute')}`;
}

/** The report never needs to know which customer hit an error. */
export function redact(text) {
  return text
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(
      /\+?\b993[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}\b/g,
      '[phone]',
    );
}

/** Slack stores `&`, `<` and `>` escaped. */
function unescapeSlack(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function messageText(message) {
  const attachments = (message.attachments ?? []).map((attachment) =>
    [attachment.title, attachment.text ?? attachment.fallback]
      .filter(Boolean)
      .join('\n'),
  );
  return unescapeSlack(
    [message.text, ...attachments].filter(Boolean).join('\n'),
  );
}

/** Joins/leaves/topic changes and the bot's own posts are not alerts. */
export function isAlert(message, ownBotId) {
  if (ownBotId && message.bot_id === ownBotId) return false;
  if (message.subtype && message.subtype !== 'bot_message') return false;
  return messageText(message).trim() !== '';
}

/** Collapses alerts with the same text, most frequent first. */
export function groupAlerts(messages) {
  const groups = new Map();
  messages.forEach((message) => {
    const text = redact(messageText(message)).trim();
    const at = Number(message.ts) * 1000;
    const group = groups.get(text);
    if (group) {
      group.count += 1;
      group.first = Math.min(group.first, at);
      group.last = Math.max(group.last, at);
    } else {
      groups.set(text, { text, count: 1, first: at, last: at });
    }
  });
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || a.first - b.first,
  );
}

/** Renders the groups for the prompt, within a size Claude reads comfortably. */
export function renderAlerts(groups) {
  const rendered = [];
  let total = 0;
  for (let i = 0; i < groups.length; i += 1) {
    const { text, count, first, last } = groups[i];
    const when =
      count > 1
        ? `${count} times, ${formatAshgabat(first)} to ${formatAshgabat(last)}`
        : `once, ${formatAshgabat(first)}`;
    const body =
      text.length > MAX_ALERT_CHARS
        ? `${text.slice(0, MAX_ALERT_CHARS)}\n[cut]`
        : text;
    const entry = `--- alert ${i + 1} (${when})\n${body}\n`;
    if (total + entry.length > MAX_TOTAL_CHARS) {
      rendered.push(
        `--- ${groups.length - i} more distinct alerts did not fit. Say so in the report.\n`,
      );
      break;
    }
    rendered.push(entry);
    total += entry.length;
  }
  return rendered.join('\n');
}

/**
 * Makes Claude's report safe to post. Alerts can quote text a shopper typed, so
 * nothing in the report may ping the channel (`<!channel>`) or hide a link
 * behind other words: every `<` is escaped, and the only links are the ones
 * added here, from `path:line` in backticks to that line on GitHub. The link
 * shows only the end of the path, to keep each line of the report short.
 */
export function toSlack(report, repoUrl, sha) {
  return report
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^&gt; /gm, '> ')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(
      /`((?:src|scripts|prisma|mobile|tools)\/[\w./[\]-]+?):(\d+)(?:-\d+)?`/g,
      (_match, path, line) =>
        `<${repoUrl}/blob/${sha}/${encodeURI(path)}#L${line}|${path.split('/').slice(-2).join('/')}:${line}>`,
    );
}

/** Splits on line breaks; the parts after the first go into the thread. */
export function splitMessage(text, max = MAX_MESSAGE_CHARS) {
  const parts = [];
  let current = '';
  text.split('\n').forEach((line) => {
    let rest = line;
    if (current && current.length + rest.length + 1 > max) {
      parts.push(current);
      current = '';
    }
    while (rest.length > max) {
      parts.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    current = current ? `${current}\n${rest}` : rest;
  });
  if (current.trim()) parts.push(current);
  return parts;
}

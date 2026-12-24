/**
 * Daily alerts report: the Slack half of .github/workflows/alerts-report.yml.
 *
 *   node report.mjs fetch <prompt-file>   read the alerts, write Claude's prompt
 *   node report.mjs post <claude-json>    post Claude's report to the dev channel
 *   node report.mjs fail [claude-json]    tell the dev channel the run failed
 *
 * The repository is public and so are its Actions logs: never print an alert,
 * the report or a Slack response here. Counts and Slack error codes are fine.
 *
 * No dependencies, so the workflow can skip `yarn install`.
 */
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';

import {
  formatAshgabat,
  groupAlerts,
  isAlert,
  renderAlerts,
  splitMessage,
  toSlack,
  windowStart,
} from './format.mjs';

const { env } = process;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;

function required(name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function slack(method, params) {
  for (let attempt = 1; ; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    const response = await fetch(
      `${env.SLACK_API_URL || 'https://slack.com/api'}/${method}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${required('ALERTS_REPORT_SLACK_TOKEN')}`,
        },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (response.status === 429 && attempt < MAX_ATTEMPTS) {
      // eslint-disable-next-line no-await-in-loop
      await sleep((Number(response.headers.get('retry-after')) || 5) * 1000);
    } else {
      if (!response.ok)
        throw new Error(`Slack ${method}: HTTP ${response.status}`);
      // eslint-disable-next-line no-await-in-loop
      const body = await response.json();
      if (!body.ok) throw new Error(`Slack ${method}: ${body.error}`);
      return body;
    }
  }
}

async function readChannel(channel, oldestMs) {
  const messages = [];
  let cursor = '';
  do {
    // eslint-disable-next-line no-await-in-loop
    const page = await slack('conversations.history', {
      channel,
      oldest: String(oldestMs / 1000),
      limit: '200',
      ...(cursor && { cursor }),
    });
    messages.push(...page.messages);
    cursor = page.has_more ? page.response_metadata?.next_cursor : '';
  } while (cursor);
  return messages;
}

async function postToDev(text) {
  const parts = splitMessage(text);
  let threadTs;
  for (let i = 0; i < parts.length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const sent = await slack('chat.postMessage', {
      channel: required('SLACK_DEV_CHANNEL_ID'),
      text: parts[i],
      unfurl_links: 'false',
      unfurl_media: 'false',
      ...(threadTs && { thread_ts: threadTs }),
    });
    threadTs ??= sent.ts;
  }
}

/** Claude's `--output-format json` result, or undefined if it never wrote one. */
function readResult(path) {
  if (!path || !existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

async function fetchAlerts(promptPath) {
  const hours = env.REPORT_HOURS ? Number(env.REPORT_HOURS) : undefined;
  if (hours !== undefined && !(hours > 0)) {
    throw new Error('hours must be a positive number');
  }
  const since = windowStart(Date.now(), env.LAST_SUCCESS_AT, hours);
  const { bot_id: ownBotId } = await slack('auth.test', {});
  const alerts = (
    await readChannel(required('SLACK_ALERTS_CHANNEL_ID'), since)
  ).filter((message) => isAlert(message, ownBotId));
  const groups = groupAlerts(alerts);
  console.log(`${alerts.length} alerts, ${groups.length} distinct`);

  const period = `since ${formatAshgabat(since)}`;
  if (alerts.length === 0) {
    await postToDev(`:white_check_mark: *Alerts report:* no alerts ${period}.`);
  } else {
    const instructions = readFileSync(
      new URL('./prompt.md', import.meta.url),
      'utf8',
    );
    writeFileSync(
      promptPath,
      [
        instructions,
        `## Recent commits on main\n\n${env.RECENT_COMMITS || 'none'}`,
        `## Alerts\n\n${alerts.length} alerts (${groups.length} distinct) ${period}, Ashgabat time.`,
        `<alerts>\n${renderAlerts(groups)}</alerts>`,
      ].join('\n\n'),
    );
  }

  if (env.GITHUB_OUTPUT) {
    appendFileSync(
      env.GITHUB_OUTPUT,
      `count=${alerts.length}\nheader=${alerts.length} alerts, ${groups.length} distinct, ${period}\n`,
    );
  }
}

async function postReport(resultPath) {
  const result = readResult(resultPath);
  const report = result?.is_error ? '' : result?.result?.trim();
  if (!report) throw new Error('Claude returned no report');

  const repoUrl = `${required('GITHUB_SERVER_URL')}/${required('GITHUB_REPOSITORY')}`;
  const body = toSlack(report, repoUrl, required('GITHUB_SHA').slice(0, 10));
  await postToDev(
    `:clipboard: *Alerts report* (${required('REPORT_HEADER')})\n\n${body}`,
  );
  console.log('Report posted');
}

async function postFailure(resultPath) {
  const result = readResult(resultPath);
  const reason = result?.is_error
    ? `\nClaude said: ${toSlack(String(result.result ?? result.subtype).slice(0, 300), '', '')}`
    : '';
  await postToDev(
    `:x: *Alerts report failed.* The next run will cover this period too. <${required('RUN_URL')}|Open the run>${reason}`,
  );
}

const [command, path] = process.argv.slice(2);
const commands = { fetch: fetchAlerts, post: postReport, fail: postFailure };

if (!commands[command]) {
  console.error('Usage: report.mjs fetch|post|fail <file>');
  process.exit(2);
}
commands[command](path).catch((error) => {
  console.error(error.message);
  process.exit(1);
});

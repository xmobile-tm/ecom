/**
 * Daily alerts report: everything .github/workflows/alerts-report.yml does
 * around Claude. `work-dir` holds the files of one run.
 *
 *   node report.mjs fetch <work-dir>   read the alerts, write Claude's prompt
 *   node report.mjs post <work-dir>    post Claude's report to the dev channel
 *   node report.mjs save <work-dir>    write the journal files (JOURNAL_DIR)
 *   node report.mjs fail <work-dir>    tell the dev channel the run failed
 *
 * This repository is public and so are its Actions logs: never print an alert,
 * the report, the journal or a Slack response here. Counts and Slack error
 * codes are fine.
 *
 * No dependencies, so the workflow can skip `yarn install`.
 */
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import {
  formatAshgabat,
  groupAlerts,
  isAlert,
  messageText,
  redact,
  renderAlerts,
  splitMessage,
  toSlack,
  windowStart,
} from './format.mjs';
import {
  ashgabatDate,
  formatHistory,
  parseHistory,
  renderTrends,
  toHistory,
} from './history.mjs';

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

const readIfExists = (path) =>
  existsSync(path) ? readFileSync(path, 'utf8') : '';

const journalFile = (name) => join(required('JOURNAL_DIR'), name);

/** Claude's `--output-format json` result, or undefined if it never wrote one. */
function readResult(workDir) {
  try {
    return JSON.parse(readFileSync(join(workDir, 'result.json'), 'utf8'));
  } catch {
    return undefined;
  }
}

/** Claude's `{ report, journal }` answer (schema.json). */
function readAnswer(workDir) {
  const result = readResult(workDir);
  const answer = result?.is_error ? undefined : result?.structured_output;
  if (!answer?.report?.trim() || !answer.journal?.trim()) {
    throw new Error('Claude returned no report');
  }
  return answer;
}

async function fetchAlerts(workDir) {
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
    const today = ashgabatDate(Date.now());
    const history = toHistory(
      alerts.map((message) => ({
        text: redact(messageText(message)),
        at: Number(message.ts) * 1000,
      })),
    );
    const past = parseHistory(readIfExists(journalFile('history.tsv')));
    writeFileSync(join(workDir, 'history.tsv'), formatHistory(history));
    writeFileSync(
      join(workDir, 'prompt.md'),
      [
        readFileSync(new URL('./prompt.md', import.meta.url), 'utf8'),
        `## Today\n\n${today}. The alert history starts ${past[0]?.date ?? 'today'}.`,
        `## Recent commits on main\n\n${env.RECENT_COMMITS || 'none'}`,
        `## Engineers' notes\n\n${readIfExists(journalFile('notes.md')) || 'none'}`,
        `## Your journal\n\n${readIfExists(journalFile('journal.md')) || 'Empty: this is your first entry.'}`,
        `## Trends\n\nCounted by code, one line per kind of alert (\`#\` stands for an id or number).\n\n${renderTrends(past, history, today)}`,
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

async function postReport(workDir) {
  const { report } = readAnswer(workDir);
  const repoUrl = `${required('GITHUB_SERVER_URL')}/${required('GITHUB_REPOSITORY')}`;
  const body = toSlack(report, repoUrl, required('GITHUB_SHA').slice(0, 10));
  await postToDev(
    `:clipboard: *Alerts report* (${required('REPORT_HEADER')})\n\n${body}`,
  );
  console.log('Report posted');
}

/** The workflow commits these files; git keeps every earlier version. */
async function saveJournal(workDir) {
  const { report, journal } = readAnswer(workDir);
  const now = Date.now();
  const today = ashgabatDate(now);

  writeFileSync(journalFile('journal.md'), `${redact(journal).trim()}\n`);
  appendFileSync(
    journalFile('history.tsv'),
    readFileSync(join(workDir, 'history.tsv')),
  );
  mkdirSync(journalFile('reports'), { recursive: true });
  appendFileSync(
    journalFile(`reports/${today}.md`),
    `# ${formatAshgabat(now)}: ${required('REPORT_HEADER')}\n\n${redact(report).trim()}\n\n`,
  );
  console.log('Journal saved');
}

async function postFailure(workDir) {
  const result = readResult(workDir);
  const reason = result?.is_error
    ? `\nClaude said: ${toSlack(String(result.result ?? result.subtype).slice(0, 300), '', '')}`
    : '';
  await postToDev(
    `:x: *Alerts report failed.* The next run will cover this period too. <${required('RUN_URL')}|Open the run>${reason}`,
  );
}

const [command, workDir] = process.argv.slice(2);
const commands = {
  fetch: fetchAlerts,
  post: postReport,
  save: saveJournal,
  fail: postFailure,
};

if (!commands[command] || !workDir) {
  console.error('Usage: report.mjs fetch|post|save|fail <work-dir>');
  process.exit(2);
}
commands[command](workDir).catch((error) => {
  console.error(error.message);
  process.exit(1);
});

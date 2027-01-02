import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const { scripts } = JSON.parse(read('package.json')) as {
  scripts: Record<string, string>;
};

const NEXT_BIN = 'node node_modules/next/dist/bin/next';
const PROD_LOGS = '/home/ubuntu/scripts';
const STAGING = '/home/ubuntu/xmobile-staging';

const units = [
  ['prod', 'xmobile-next', 'start', `${PROD_LOGS}/next-server.log`],
  ['prod', 'xmobile-ws', 'start:ws', `${PROD_LOGS}/websocket-server.log`],
  [
    'prod',
    'xmobile-batch',
    'start:batch-runner',
    `${PROD_LOGS}/batch-runner.log`,
  ],
  [
    'staging',
    'xmobile-staging-next',
    'start:staging',
    `${STAGING}/logs/next-server.log`,
  ],
  [
    'staging',
    'xmobile-staging-ws',
    'start:ws',
    `${STAGING}/logs/websocket-server.log`,
  ],
] as const;

const warmupUnits = [
  ['prod', 'xmobile-warmup', 'xmobile-next', 3000],
  ['staging', 'xmobile-staging-warmup', 'xmobile-staging-next', 3001],
] as const;

describe('systemd units', () => {
  it.each(['prod', 'staging'])('has no untested %s unit', (env) => {
    const files = fs
      .readdirSync(path.join(root, 'scripts/systemd', env))
      .filter((file) => file.endsWith('.service'));
    expect(files.sort()).toEqual(
      [...units, ...warmupUnits]
        .filter(([unitEnv]) => unitEnv === env)
        .map(([, name]) => `${name}.service`)
        .sort(),
    );
  });

  it.each(units)('%s/%s runs `yarn %s`', (env, name, script, log) => {
    const lines = read(`scripts/systemd/${env}/${name}.service`).split('\n');

    // The command must stay the same as the package.json script.
    const command = scripts[script].replace(/^next /, `${NEXT_BIN} `);
    expect(lines).toContain(`ExecStart=/usr/bin/${command}`);
    expect(lines).toContain(
      `WorkingDirectory=${env === 'prod' ? '/home/ubuntu/xmobile-v1' : STAGING}`,
    );
    expect(lines).toContain('User=ubuntu');
    expect(lines).toContain('Restart=always');
    expect(lines).toContain('StartLimitIntervalSec=0');
    expect(lines).toContain('WantedBy=multi-user.target');
    expect(lines).toContain(`StandardOutput=append:${log}`);
    expect(read(`scripts/systemd/${env}/logrotate.conf`)).toContain(log);
  });

  it.each(warmupUnits)(
    '%s/%s warms pages on port %d',
    (env, name, nextUnit, port) => {
      const content = read(`scripts/systemd/${env}/${name}.service`);
      const lines = content.split('\n');

      expect(lines).toContain('Type=oneshot');
      expect(lines).toContain('User=ubuntu');
      expect(lines).toContain('Group=ubuntu');
      expect(lines).toContain(`After=${nextUnit}.service`);
      expect(lines).toContain(
        `ExecStart=/usr/bin/node /usr/local/lib/xmobile/${env}/warm-pages.mjs http://127.0.0.1:${port}`,
      );
      expect(lines).toContain('TimeoutStartSec=3h');
      expect(lines).toContain('SuccessExitStatus=143');
      expect(lines).toContain('StandardOutput=journal');
      expect(content).not.toMatch(/^Restart=/m);
      expect(content).not.toMatch(/^\[Install\]/m);
    },
  );

  it('runs a Next.js file that exists', () => {
    expect(
      fs.existsSync(path.join(root, 'node_modules/next/dist/bin/next')),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(root, 'scripts/systemd/warm-pages.mjs')),
    ).toBe(true);
  });

  it('never points a staging unit at production', () => {
    [...units, ...warmupUnits]
      .filter(([env]) => env === 'staging')
      .forEach(([, name]) => {
        expect(read(`scripts/systemd/staging/${name}.service`)).not.toMatch(
          /xmobile-v1|\/home\/ubuntu\/scripts|:?(3000|4000)\b/,
        );
      });
  });
});

describe('deploy workflows', () => {
  const prod = read('.github/workflows/build-and-deploy.yml');
  const staging = read('.github/workflows/staging-build-and-deploy.yml');
  const batch = read('.github/workflows/deploy-batch-runner.yml');

  it('install only their own environment', () => {
    expect(prod).toContain('scripts/systemd/install.sh prod;');
    expect(prod).not.toContain('install.sh staging');
    expect(staging).toContain('scripts/systemd/install.sh staging;');
    expect(staging).not.toContain('install.sh prod');
  });

  // An older commit's own script would start processes outside systemd.
  it('restart with the installed scripts, not the deployed commit', () => {
    expect(prod).toMatch(/^ +\/home\/ubuntu\/scripts\/restart-server\.sh$/m);
    expect(prod).not.toContain('prod_scripts/restart-server.sh');
    expect(staging).toContain(
      '/usr/local/lib/xmobile/staging/services.sh staging restart',
    );
    expect(batch).toContain('/home/ubuntu/scripts/restart-batch-runner.sh');
  });

  it('ship the scripts folder with every build', () => {
    expect(prod).toMatch(/for item in .*\bscripts\b/);
    expect(staging).toMatch(/for item in .*\bscripts\b/);
  });

  it('starts warm-up only in production, after restart', () => {
    const restartIndex = prod.search(
      /^ +\/home\/ubuntu\/scripts\/restart-server\.sh$/m,
    );
    const warmupIndex = prod.search(
      /^ +sudo systemctl restart --no-block xmobile-warmup\.service \|\| .+$/m,
    );
    expect(restartIndex).toBeGreaterThan(-1);
    expect(warmupIndex).toBeGreaterThan(restartIndex);
    expect(staging).not.toMatch(/warmup/i);
  });
});

describe('server scripts', () => {
  it.each([
    ['prod_scripts/start-server.sh', 'prod start'],
    ['prod_scripts/stop-server.sh', 'prod stop'],
    ['prod_scripts/restart-server.sh', 'prod restart'],
    ['prod_scripts/restart-batch-runner.sh', 'prod restart-batch'],
    ['staging_scripts/start-server.sh', 'staging start'],
    ['staging_scripts/stop-server.sh', 'staging stop'],
    ['staging_scripts/restart-server.sh', 'staging restart'],
  ])('%s is an executable bash script', (file, args) => {
    const content = read(`scripts/${file}`);
    // Without this first line systemd refused to run the old start script.
    expect(content.startsWith('#!/bin/bash\n')).toBe(true);
    expect(content).toContain(
      `/usr/local/lib/xmobile/${args.split(' ')[0]}/services.sh ${args}\n`,
    );
    expect(() =>
      fs.accessSync(path.join(root, 'scripts', file), fs.constants.X_OK),
    ).not.toThrow();
  });
});

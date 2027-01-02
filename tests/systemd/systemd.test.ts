import path from 'node:path';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const APP = '/home/ubuntu/xmobile-v1';
const STAGING = '/home/ubuntu/xmobile-staging';
const SCRIPTS = '/home/ubuntu/scripts';
const PROD_UNITS = ['xmobile-next', 'xmobile-ws', 'xmobile-batch'];
const STAGING_UNITS = ['xmobile-staging-next', 'xmobile-staging-ws'];
const ALL_UNITS = [...PROD_UNITS, ...STAGING_UNITS];
const WARMUP_UNITS = ['xmobile-warmup', 'xmobile-staging-warmup'];

// The tests share one container and run in order, like the life of the VM.
describe('systemd services on a VM-like machine', () => {
  let vm: StartedTestContainer;

  const run = async (command: string, user = 'ubuntu') => {
    const { exitCode, output } = await vm.exec(['bash', '-c', command], {
      user,
      env: { READY_TIMEOUT: '15' },
    });
    return { exitCode, output: output.trim() };
  };
  /** Runs a command that must succeed and returns its output. */
  const sh = async (command: string, user = 'ubuntu') => {
    const { exitCode, output } = await run(command, user);
    if (exitCode !== 0) throw new Error(`${command}\n${output}`);
    return output;
  };
  const until = async (command: string, seconds = 30) =>
    sh(
      `for i in $(seq ${seconds * 5}); do if ${command}; then exit 0; fi; sleep 0.2; done; echo timed out; exit 1`,
    );
  const isActive = async (unit: string) =>
    (await run(`systemctl is-active ${unit}`)).output;
  const mainPid = (unit: string) =>
    sh(`systemctl show -p MainPID --value ${unit}`);
  const ping = (port: number) =>
    run(`curl -s -m 5 http://127.0.0.1:${port}/api/ping`);
  const booted = () =>
    until(
      '[[ "$(systemctl is-system-running 2>/dev/null)" =~ ^(running|degraded)$ ]]',
      60,
    );
  const layOutApp = async (dir: string, wsPort: number) =>
    sh(`cd ${dir} && mkdir -p node_modules/next/dist/bin dist/ws-server batch-runner-dist/scripts/batch-runner logs
      cp /stubs/next.js node_modules/next/dist/bin/next
      cp /stubs/ws.js dist/ws-server/index.js
      cp /stubs/batch.js batch-runner-dist/scripts/batch-runner/batch-runner.js
      echo STUB_WS_PORT=${wsPort} > .env
      rm -rf scripts && cp -r /repo-scripts scripts`);
  const warmUp = async () => {
    // 3 stub slugs x 5 locales = 15 pages; grep -c exits 1 on zero matches.
    const countCmd =
      "sudo journalctl -u xmobile-warmup --no-pager | grep -Fc 'Done: 15 pages, 0 failures' || true";
    const beforeLines = Number(await sh(`wc -l < ${SCRIPTS}/next-server.log`));
    const beforeDone = Number(await sh(countCmd));
    const startedAt = Date.now();
    await sh('sudo systemctl restart --no-block xmobile-warmup.service');
    expect(Date.now() - startedAt).toBeLessThan(5000);
    await until(
      `[ "$(${countCmd})" -eq ${beforeDone + 1} ] && [ "$(systemctl is-active xmobile-warmup)" = "inactive" ]`,
    );
    return sh(`tail -n +${beforeLines + 1} ${SCRIPTS}/next-server.log`);
  };

  beforeAll(async () => {
    const image = await GenericContainer.fromDockerfile(__dirname)
      .withBuildkit()
      .build('xmobile-systemd-test', { deleteOnExit: false });
    vm = await image
      .withPrivilegedMode()
      .withTmpFs({ '/run': '', '/run/lock': '' })
      .withCopyDirectoriesToContainer([
        { source: path.join(__dirname, 'stubs'), target: '/stubs' },
        ...['systemd', 'prod_scripts', 'staging_scripts'].map((dir) => ({
          source: path.join(root, 'scripts', dir),
          target: `/repo-scripts/${dir}`,
        })),
      ])
      .start();
    await booted();
    await layOutApp(APP, 4000);
    await layOutApp(STAGING, 4001);
    // The unit that failed on 2026-12-21.
    await sh(
      `printf '[Service]\\nExecStart=${SCRIPTS}/start-server.sh\\n[Install]\\nWantedBy=multi-user.target\\n' > /etc/systemd/system/xmobile.service && systemctl enable xmobile`,
      'root',
    );
  });

  afterAll(async () => {
    await vm?.stop();
  });

  it('installs without starting or restarting anything', async () => {
    await sh(`cd ${APP} && scripts/systemd/install.sh prod`);
    await sh(`cd ${STAGING} && scripts/systemd/install.sh staging`);
    for (const unit of ALL_UNITS) {
      expect(await sh(`systemctl is-enabled ${unit}`)).toBe('enabled');
      expect(await isActive(unit)).toBe('inactive');
    }
    for (const unit of WARMUP_UNITS) {
      expect((await run(`systemctl is-enabled ${unit}`)).output).toBe('static');
      expect(await isActive(unit)).toBe('inactive');
    }
    expect(
      (await run('test -e /etc/systemd/system/xmobile.service')).exitCode,
    ).toBe(1);
    expect(
      await sh(`stat -c %U ${SCRIPTS}/*.log ${STAGING}/logs/*.log | sort -u`),
    ).toBe('ubuntu');
  });

  it('takes over from processes started by hand', async () => {
    await sh(
      `cd ${APP} && (setsid node node_modules/next/dist/bin/next start -p 3000 &>/dev/null &) ; (setsid node --env-file=.env dist/ws-server/index.js &>/dev/null &)`,
    );
    await until(
      'curl -s http://127.0.0.1:3000/ && curl -s http://127.0.0.1:4000/',
    );

    const output = await sh(`${SCRIPTS}/restart-server.sh`);
    expect(output).toContain('Port 3000 is held by a process outside systemd');
    expect(await isActive('xmobile-next')).toBe('active');
    expect(await isActive('xmobile-ws')).toBe('active');
    expect((await ping(3000)).output).toBe(APP);
    expect(await sh('pgrep -fc "bin/[n]ext start.*-p 3000"')).toBe('1');
  });

  it('never runs two batch runners', async () => {
    await sh(
      `cd ${APP} && (setsid node --env-file=.env batch-runner-dist/scripts/batch-runner/batch-runner.js &>/dev/null &)`,
    );
    await sh(`${SCRIPTS}/restart-batch-runner.sh`);
    expect(await sh('pgrep -fc "^/?[a-z/]*node .*[b]atch-runner.js"')).toBe(
      '1',
    );
    expect(await isActive('xmobile-batch')).toBe('active');
  });

  it('runs staging beside production', async () => {
    await sh(`${STAGING}/scripts/staging_scripts/restart-server.sh`);
    expect((await ping(3001)).output).toBe(STAGING);
    expect((await ping(3000)).output).toBe(APP);
  });

  it('runs every service as ubuntu', async () => {
    for (const unit of ALL_UNITS) {
      expect(await sh(`ps -o user= -p ${await mainPid(unit)}`)).toBe('ubuntu');
    }
  });

  it('brings every service back after a crash', async () => {
    const before = await Promise.all(ALL_UNITS.map(mainPid));
    await sh(`kill -9 ${before.join(' ')}`, 'root');
    for (const [i, unit] of ALL_UNITS.entries()) {
      await until(
        `p=$(systemctl show -p MainPID --value ${unit}); [ "$p" != 0 ] && [ "$p" != ${before[i]} ]`,
      );
    }
    await until(
      'curl -sf http://127.0.0.1:3000/ && curl -sf http://127.0.0.1:3001/',
    );
  });

  it('keeps retrying long after 5 failures, and recovers by itself', async () => {
    // Retry quickly, so the test doesn't wait 5 seconds each time.
    await sh(
      'mkdir -p /run/systemd/system/xmobile-next.service.d && printf "[Service]\\nRestartSec=100ms\\n" > /run/systemd/system/xmobile-next.service.d/fast.conf && systemctl daemon-reload',
      'root',
    );
    await sh(`touch ${APP}/broken && sudo systemctl restart xmobile-next`);
    await until(
      '[ "$(systemctl show -p NRestarts --value xmobile-next)" -ge 12 ]',
    );
    await sh(`rm ${APP}/broken`);
    await until('curl -sf http://127.0.0.1:3000/');
    await sh(
      'rm -r /run/systemd/system/xmobile-next.service.d && systemctl daemon-reload',
      'root',
    );
  });

  it.each([
    ['crashes on start', 'broken'],
    ['answers with errors', 'failing'],
  ])('fails the deploy when the app %s', async (_, flag) => {
    await sh(`touch ${APP}/${flag}`);
    const { exitCode, output } = await run(
      `READY_TIMEOUT=4 ${SCRIPTS}/restart-server.sh`,
    );
    await sh(`rm ${APP}/${flag}`);
    expect(exitCode).toBe(1);
    expect(output).toContain('were not ready within 4s');
    await sh(`${SCRIPTS}/restart-server.sh`);
  });

  it('stops cleanly and stays stopped', async () => {
    await sh(`${SCRIPTS}/stop-server.sh`);
    await sh('sleep 6');
    expect(await isActive('xmobile-next')).toBe('inactive');
    expect(await isActive('xmobile-ws')).toBe('inactive');
    expect((await ping(3000)).exitCode).not.toBe(0);
    expect(await isActive('xmobile-batch')).toBe('active');
    await sh(`${SCRIPTS}/start-server.sh`);
  });

  it('changes nothing when a unit is invalid', async () => {
    const installed =
      'cat /etc/systemd/system/xmobile-*.service /usr/local/lib/xmobile/prod/* | md5sum';
    const before = await sh(installed);
    const { exitCode } = await run(
      `cp -r ${APP}/scripts /tmp/bad && echo '# changed' >> /tmp/bad/systemd/services.sh && sed -i 's|^ExecStart=.*|ExecStart=/no/such/program|' /tmp/bad/systemd/prod/xmobile-ws.service && /tmp/bad/systemd/install.sh prod`,
    );
    expect(exitCode).not.toBe(0);
    expect(await sh(installed)).toBe(before);
  });

  it("doesn't let a staging deploy change production", async () => {
    const production = `cat /etc/systemd/system/xmobile-{next,ws,batch,warmup}.service /usr/local/lib/xmobile/prod/* ${SCRIPTS}/*.sh /etc/logrotate.d/xmobile-prod | md5sum`;
    const before = await sh(production);
    const pids = await Promise.all(PROD_UNITS.map(mainPid));
    await sh(
      `cp -r ${STAGING}/scripts /tmp/branch && echo '# changed' >> /tmp/branch/systemd/services.sh && /tmp/branch/systemd/install.sh staging && /usr/local/lib/xmobile/staging/services.sh staging restart`,
    );
    expect(await sh(production)).toBe(before);
    expect(await Promise.all(PROD_UNITS.map(mainPid))).toEqual(pids);
  });

  it('warms pages in the background after a restart', async () => {
    await sh(`${SCRIPTS}/restart-server.sh`);
    const log = await warmUp();
    expect(log).toContain('request /api/category');
    expect(log).toContain('request /api/product/slugs');
    expect(log).toContain('request /ru/product-category/phones');
    expect(log).toContain('request /en/product-category/accessories');
    expect(log).toContain('request /ch/product/iphone-16');
  });

  it('survives a rollback to a commit from before systemd', async () => {
    // Such a commit has no installer, and its script starts processes itself.
    await sh(
      `cd ${APP} && rm -rf scripts/systemd && printf 'node node_modules/next/dist/bin/next start -p 3000 &\\n' > scripts/prod_scripts/restart-server.sh`,
    );
    // The two steps of build-and-deploy.yml.
    await sh(
      `cd ${APP} && if [ -f scripts/systemd/install.sh ]; then scripts/systemd/install.sh prod; fi; ${SCRIPTS}/restart-server.sh`,
    );
    expect(await sh('pgrep -fc "bin/[n]ext start.*-p 3000"')).toBe('1');
    expect(await isActive('xmobile-next')).toBe('active');
  });

  it('still warms pages after a rollback removes scripts/systemd', async () => {
    expect((await run(`test -e ${APP}/scripts/systemd`)).exitCode).toBe(1);
    const log = await warmUp();
    expect(log).toContain('request /ru/product-category/phones');
    expect(log).toContain('request /ru/product/iphone-16');
  });

  it('rotates logs without losing the services output', async () => {
    const log = `${SCRIPTS}/next-server.log`;
    await sh('logrotate -f /etc/logrotate.d/xmobile-prod', 'root');
    expect(await sh(`ls ${log}.1.gz`)).toContain('.1.gz');
    await sh('curl -s http://127.0.0.1:3000/after-rotation');
    expect(await sh(`cat ${log}`)).toContain('request /after-rotation');
    expect(Number(await sh(`stat -c %s ${log}`))).toBeLessThan(1000);
  });

  it('starts everything after a reboot, with nobody logged in', async () => {
    const bootId = await sh(
      'systemctl show -p KernelTimestampMonotonic; stat -c %Y /run/systemd',
    );
    const countProduct = () =>
      sh(
        `grep -Fc 'request /ru/product/iphone-16' ${SCRIPTS}/next-server.log || true`,
      );
    const warmedBefore = await countProduct();
    await vm.restart();
    await booted();
    expect(
      await sh(
        'systemctl show -p KernelTimestampMonotonic; stat -c %Y /run/systemd',
      ),
    ).not.toBe(bootId);
    for (const unit of ALL_UNITS) {
      await until(`systemctl is-active --quiet ${unit}`);
    }
    await until(
      'curl -sf http://127.0.0.1:3000/ && curl -sf http://127.0.0.1:3001/',
    );
    expect(await countProduct()).toBe(warmedBefore);
    for (const unit of WARMUP_UNITS) {
      expect(await isActive(unit)).toBe('inactive');
    }
    expect(
      await sh('systemctl list-units --failed --plain --no-legend "xmobile*"'),
    ).toBe('');
  });
});

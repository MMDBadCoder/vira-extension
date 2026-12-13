import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const probe = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test',
  '--grep', 'runtime error failure probe$',
  '--reporter=json,html',
], {
  env: {
    ...process.env,
    VIRA_RUNTIME_PROBE: '1',
    VIRA_E2E_OUTPUT: 'test-results/probe',
    PLAYWRIGHT_HTML_OUTPUT_DIR: 'playwright-report-probe',
  },
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});

try {
  assert.ifError(probe.error);
  assert.equal(probe.status, 1, 'The intentional runtime errors should fail the Playwright run');
  const report = JSON.parse(probe.stdout);
  const [result] = report.suites.flatMap((suite) => suite.specs)
    .flatMap((spec) => spec.tests).flatMap((test) => test.results);
  assert.equal(report.stats.unexpected, 1);
  assert.equal(result.status, 'failed');
  assert.equal(result.errors.length, 1, 'Only the diagnostic fixture should fail the probe');

  const message = result.errors[0].message;
  assert.match(message, /Browser runtime errors/);
  const probeErrors = [
    /\[error\][^\n]*vira-intentional-console-error/,
    /\[error\][^\n]*vira-intentional-worker-console-error/,
    /\[uncaught\][^\n]*vira-intentional-runtime-error/,
    /\[worker uncaught\][^\n]*vira-intentional-worker-runtime-error/,
  ];

  const attachment = (name) => {
    const path = result.attachments.find((entry) => entry.name === name)?.path;
    assert.ok(path, `Missing ${name} artifact`);
    return readFile(path);
  };
  const [log, screenshot, trace] = await Promise.all([
    attachment('browser console'),
    attachment('failure-page-0'),
    attachment('trace'),
  ]);
  for (const error of probeErrors) {
    assert.match(message, error);
    assert.match(log.toString(), error);
  }
  assert.equal(screenshot.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(trace.subarray(0, 4).toString('hex'), '504b0304');
  console.log('Runtime error probe passed. Popup and worker errors failed Playwright and produced logs, a PNG, and a trace.');
} catch (error) {
  console.error(probe.stdout);
  throw error;
}

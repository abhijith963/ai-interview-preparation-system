import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { assertOwnedDatabase } from './preserved-demo-ownership.mjs';
import { startDemoWeb } from './preserved-demo-web.mjs';

test('demo web middleware serves the app without installing Vite shutdown listeners', { timeout: 30000 }, async () => {
  const existingListeners = new Set(process.listeners('SIGTERM'));
  const web = await startDemoWeb({ port: 0 });
  try {
    const response = await fetch(`http://127.0.0.1:${web.address().port}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<div id="root"/);
    assert.equal((await fetch(`http://127.0.0.1:${web.address().port}/src/main.jsx`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${web.address().port}/@vite/client`)).status, 200);
    assert.deepEqual(process.listeners('SIGTERM').filter((listener) => !existingListeners.has(listener)), []);
  } finally {
    await web.close();
  }
});

test('demo web permits asynchronous cleanup to finish on SIGTERM', { timeout: 30000 }, async () => {
  const fixture = `import { startDemoWeb } from './scripts/preserved-demo-web.mjs';
    const web = await startDemoWeb({ port: 0 });
    process.once('SIGTERM', async () => { await web.close(); await new Promise(r => setTimeout(r, 100)); console.log('cleanup finished'); });
    console.log('ready');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', fixture], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  try {
    while (!output.includes('ready')) {
      if (child.exitCode !== null) throw new Error('Synthetic web server exited before startup.');
      await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('Synthetic web server exited before startup.'); })]);
    }
    child.kill('SIGTERM');
    const [code] = await once(child, 'exit');
    assert.equal(code, 0);
    assert.match(output, /cleanup finished/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
});

test('ownership probe accepts only its child database and does not create app collections', { timeout: 30000 }, async () => {
  const server = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  const uri = server.getUri('ownership_probe');
  const pid = server.instanceInfo.instance.mongodProcess.pid;
  let inspector;
  try {
    // A model registered on the default connection must not be applied by the probe.
    mongoose.model('ProbeSentinel', new mongoose.Schema({ marker: { type: String, index: true } }));
    await assertOwnedDatabase(uri, pid);
    await assert.rejects(assertOwnedDatabase(uri, pid + 1), /already used by another database/);
    await assert.rejects(assertOwnedDatabase(uri, undefined), /did not start/);
    inspector = await mongoose.createConnection(uri, { autoIndex: false, autoCreate: false }).asPromise();
    assert.deepEqual(await inspector.db.listCollections().toArray(), []);
  } finally {
    await inspector?.close();
    mongoose.deleteModel('ProbeSentinel');
    await server.stop();
  }
});

test('launcher exits cleanly when mongod is missing without reaching any database', { timeout: 15000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'preserved-demo-missing-mongod-'));
  try {
    const fakeDatabasePath = join(directory, '.mongodb', 'manual-sample');
    await mkdir(fakeDatabasePath, { recursive: true });
    await writeFile(join(fakeDatabasePath, 'WiredTiger'), 'synthetic placeholder');
    const launcher = fileURLToPath(new URL('./start-preserved-demo.mjs', import.meta.url));
    await assert.rejects(promisify(execFile)(process.execPath, [launcher], {
      cwd: directory,
      env: { PATH: '/nonexistent', SESSION_SECRET: 'isolated-missing-mongod-test-secret', AI_PROVIDER_ENABLED: 'false', NODE_ENV: 'test' },
      timeout: 10000,
    }), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Could not start preserved demo: spawn mongod ENOENT/);
      return true;
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

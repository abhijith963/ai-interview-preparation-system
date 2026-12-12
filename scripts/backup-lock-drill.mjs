// Safety drill only: two temporary local databases, no connection to the preserved demo.
import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';

const execFile = promisify(execFileCallback);
const directory = await mkdtemp(path.join(tmpdir(), 'interview-backup-lock-drill-'));
let source;
let target;
let client;
let destination;
let locked = false;
let pendingWrite;
try {
  source = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  target = await MongoMemoryServer.create({ binary: { systemBinary: '/usr/bin/mongod' } });
  const sourcePort = new URL(source.getUri()).port;
  const targetPort = new URL(target.getUri()).port;
  assert.notEqual(sourcePort, targetPort);
  assert.notEqual(sourcePort, '27029');
  assert.notEqual(targetPort, '27029');
  client = await MongoClient.connect(source.getUri());
  const database = client.db('isolated_lock_source');
  await database.collection('synthetic').insertOne({ marker: 'before' });
  const result = await client.db('admin').command({ fsync: 1, lock: true, fsyncLockAcquisitionTimeoutMillis: 5000 });
  locked = true;
  assert.equal(Number(result.lockCount), 1);
  pendingWrite = database.collection('synthetic').insertOne({ marker: 'after' });
  const docker = ['run', '--rm', '--pull=never', '--network=host', '--user', `${process.getuid()}:${process.getgid()}`, '--mount', `type=bind,src=${directory},dst=/backup`, 'mongo:latest'];
  await execFile('docker', [...docker, 'mongodump', '--host', '127.0.0.1', '--port', sourcePort, '--db', 'isolated_lock_source', '--archive=/backup/drill.archive', '--gzip'], { timeout: 30_000 });
  const unlocked = await client.db('admin').command({ fsyncUnlock: 1 });
  locked = false;
  assert.equal(Number(unlocked.lockCount), 0);
  await pendingWrite;
  assert.equal(await database.collection('synthetic').countDocuments(), 2);
  await execFile('docker', [...docker, 'mongorestore', '--host', '127.0.0.1', '--port', targetPort, '--archive=/backup/drill.archive', '--gzip', '--stopOnError', '--nsFrom=isolated_lock_source.*', '--nsTo=isolated_lock_restored.*'], { timeout: 30_000 });
  destination = await MongoClient.connect(target.getUri());
  const restored = await destination.db('isolated_lock_restored').collection('synthetic').find({}).toArray();
  assert.equal(restored.length, 1);
  assert.equal(restored[0].marker, 'before');
  console.log(JSON.stringify({ passed: true, database: 'isolated', writesPausedDuringDump: true, writesResumed: true, restoredPreLockState: true }));
} finally {
  if (locked && client) await client.db('admin').command({ fsyncUnlock: 1 });
  await pendingWrite?.catch(() => {});
  await client?.close();
  await destination?.close();
  await source?.stop();
  await target?.stop();
  await rm(directory, { recursive: true, force: true });
}

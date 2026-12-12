// Save a private, lossless snapshot of the explicit temporary database.
// The destination is created exclusively; existing snapshots are never overwritten.
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import mongodb from 'mongodb';

const { BSON: { EJSON }, MongoClient } = mongodb;

const source = process.env.SAMPLE_SOURCE_URI;
if (!source || !/^mongodb:\/\/127\.0\.0\.1:\d+\/test$/.test(source)) {
  throw new Error('SAMPLE_SOURCE_URI must identify the local temporary test database.');
}
const directory = path.resolve('.mongodb');
await mkdir(directory, { recursive: true, mode: 0o700 });
const filename = path.join(directory, `interview-snapshot-${Date.now()}.json`);
const client = new MongoClient(source);
try {
  await client.connect();
  const database = client.db('test');
  const names = (await database.listCollections({}, { nameOnly: true }).toArray())
    .map(({ name }) => name).filter((name) => !name.startsWith('system.')).sort();
  const collections = {};
  for (const name of names) collections[name] = await database.collection(name).find({}).toArray();
  const snapshot = EJSON.stringify({ version: 1, collections }, { relaxed: false });
  const restored = EJSON.parse(snapshot, { relaxed: false });
  for (const name of names) {
    if (restored.collections[name].length !== collections[name].length) throw new Error('Snapshot validation failed.');
  }
  const file = await open(filename, 'wx', 0o600);
  try { await file.writeFile(snapshot); await file.sync(); } finally { await file.close(); }
  const disk = EJSON.parse(await readFile(filename, 'utf8'), { relaxed: false });
  for (const name of names) {
    if (disk.collections[name].length !== collections[name].length) throw new Error('On-disk snapshot validation failed.');
  }
  console.log(JSON.stringify({ saved: filename, collections: Object.fromEntries(names.map((name) => [name, collections[name].length])) }));
} finally {
  await client.close();
}

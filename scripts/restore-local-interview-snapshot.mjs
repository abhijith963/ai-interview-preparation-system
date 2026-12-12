// Restore one local snapshot into an empty, dedicated local demo database.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import mongodb from 'mongodb';

const { BSON: { EJSON }, MongoClient } = mongodb;
const filename = process.argv[2];
if (!filename || path.dirname(path.resolve(filename)) !== path.resolve('.mongodb')) throw new Error('Provide a snapshot directly inside .mongodb.');
const snapshot = EJSON.parse(await readFile(path.resolve(filename), 'utf8'));
if (snapshot.version !== 1 || !snapshot.collections?.users || !snapshot.collections?.interviewsessions) throw new Error('Snapshot is missing required data.');
const client = new MongoClient('mongodb://127.0.0.1:27029/interview_demo');
try {
  await client.connect();
  const database = client.db('interview_demo');
  const existing = await database.listCollections({}, { nameOnly: true }).toArray();
  if (existing.some(({ name }) => !name.startsWith('system.'))) throw new Error('The demo database is not empty; no data was overwritten.');
  for (const [name, documents] of Object.entries(snapshot.collections)) {
    if (!/^[a-zA-Z0-9._-]+$/.test(name) || name.startsWith('system.')) throw new Error('Unexpected collection name.');
    if (documents.length) await database.collection(name).insertMany(documents);
  }
  for (const [name, documents] of Object.entries(snapshot.collections)) {
    if (documents.length && await database.collection(name).countDocuments() !== documents.length) throw new Error('Restored count did not match snapshot.');
  }
  console.log(JSON.stringify({ restored: true, users: snapshot.collections.users.length, interviews: snapshot.collections.interviewsessions.length }));
} finally {
  await client.close();
}

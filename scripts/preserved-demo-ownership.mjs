import mongoose from 'mongoose';

// Probe on an isolated connection with no application models or sessions.
// Only the child MongoDB process started by this demo may be used.
export async function assertOwnedDatabase(uri, expectedPid, timeoutMs = 30000) {
  if (!Number.isSafeInteger(expectedPid) || expectedPid < 1) throw new Error('The local database process did not start.');
  const connection = mongoose.createConnection(uri, { serverSelectionTimeoutMS: timeoutMs, autoIndex: false, autoCreate: false });
  try {
    await connection.asPromise();
    const status = await connection.db.admin().serverStatus();
    if (Number(status.pid) !== expectedPid) throw new Error('Port 27029 is already used by another database.');
  } finally {
    await connection.close();
  }
}

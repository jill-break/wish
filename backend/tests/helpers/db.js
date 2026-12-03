const crypto = require('crypto');
const mongoose = require('mongoose');

// Connects mongoose to the shared in-memory server started in globalSetup.
// Each test file gets its own database so parallel workers don't collide.
async function connect() {
  const uri = process.env.MONGO_TEST_URI;
  if (!uri) throw new Error('MONGO_TEST_URI is not set; run tests via `npm test`');
  await mongoose.connect(uri, { dbName: `test-${crypto.randomUUID()}` });
}

// Removes every document so each test starts from a clean database.
async function clear() {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

async function disconnect() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

module.exports = { connect, clear, disconnect };

const { MongoMemoryServer } = require('mongodb-memory-server');

// Starts one in-memory MongoDB for the whole test run. This runs outside
// any test timeout, so the first-run mongod binary download can't fail a hook.
module.exports = async () => {
  const mongod = await MongoMemoryServer.create();
  globalThis.__MONGOD__ = mongod;
  // Worker processes are spawned after this runs and inherit process.env.
  process.env.MONGO_TEST_URI = mongod.getUri();
};

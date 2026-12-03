const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const INDEX = path.join(__dirname, '..', 'index.js');

// Runs the real entry point from an empty directory, so dotenv finds no .env
// file and only the environment given here applies.
function start(env) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wish-startup-'));
  const childEnv = { ...process.env, ...env, MONGO_URI: 'mongodb://127.0.0.1:1/never-used' };
  delete childEnv.JWT_SECRET;
  if (env.JWT_SECRET !== undefined) childEnv.JWT_SECRET = env.JWT_SECRET;
  try {
    return spawnSync(process.execPath, [INDEX], { cwd, env: childEnv, encoding: 'utf8', timeout: 10_000 });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

describe('server startup', () => {
  it.each([
    ['unset', {}],
    ['empty', { JWT_SECRET: '' }],
    ['whitespace only', { JWT_SECRET: '  ' }],
  ])('exits with code 1 before connecting to MongoDB when JWT_SECRET is %s', (_label, env) => {
    const result = start(env);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FATAL: JWT_SECRET is not set');
    expect(result.stdout).not.toContain('Attempting to connect to MongoDB');
  });

  it('gets past the check and starts connecting when JWT_SECRET is set', () => {
    // MONGO_URI points at a closed port, so the server retries forever; the
    // timeout kills it once we know it got past the secret check.
    const result = start({ JWT_SECRET: 'a-real-secret' });

    expect(result.stdout).toContain('Attempting to connect to MongoDB');
    expect(result.stderr).not.toContain('FATAL');
  }, 20_000);
});

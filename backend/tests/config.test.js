const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { getJwtSecret } = require('../config');

describe('getJwtSecret', () => {
  const original = process.env.JWT_SECRET;

  afterEach(() => {
    if (original === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = original;
  });

  it('returns the configured secret', () => {
    process.env.JWT_SECRET = 'a-real-secret';
    expect(getJwtSecret()).toBe('a-real-secret');
  });

  it('throws when the secret is not set', () => {
    delete process.env.JWT_SECRET;
    expect(() => getJwtSecret()).toThrow('JWT_SECRET environment variable is not set');
  });

  it.each(['', '   '])('throws when the secret is blank (%j)', (value) => {
    process.env.JWT_SECRET = value;
    expect(() => getJwtSecret()).toThrow('JWT_SECRET environment variable is not set');
  });
});

describe('server startup (index.js)', () => {
  // Runs the real entry point. cwd is a temp dir so a developer's backend/.env
  // cannot supply the secret, and MONGO_URI points nowhere so a server that
  // wrongly kept going would hang and be killed by the timeout.
  const start = (env) =>
    spawnSync(process.execPath, [path.join(__dirname, '..', 'index.js')], {
      cwd: os.tmpdir(),
      env: { PATH: process.env.PATH, MONGO_URI: 'mongodb://127.0.0.1:1/none', ...env },
      encoding: 'utf8',
      timeout: 10000,
    });

  it('exits with an error instead of starting when JWT_SECRET is missing', () => {
    const result = start({});

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FATAL: JWT_SECRET environment variable is not set');
    expect(result.stdout).not.toContain('Attempting to connect to MongoDB');
  });

  it('exits with an error when JWT_SECRET is blank', () => {
    const result = start({ JWT_SECRET: '  ' });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('FATAL: JWT_SECRET environment variable is not set');
  });

  it('gets past the check when JWT_SECRET is set', () => {
    const result = start({ JWT_SECRET: 'a-real-secret' });

    // Killed by the timeout while retrying the unreachable database
    expect(result.status).not.toBe(1);
    expect(result.stderr).not.toContain('FATAL');
    expect(result.stdout).toContain('Attempting to connect to MongoDB');
  }, 20000);
});

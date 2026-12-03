const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app');
const User = require('../models/User');
const db = require('./helpers/db');
const { resetAllRateLimits } = require('../middleware/rateLimit');

process.env.JWT_SECRET = 'test-secret';

const validUser = { name: 'Alice', email: 'alice@example.com', password: 'hunter22' };

beforeAll(db.connect);
afterEach(db.clear);
afterEach(resetAllRateLimits);
afterAll(db.disconnect);

const register = (body = validUser) => request(app).post('/api/auth/register').send(body);

describe('POST /api/auth/register', () => {
  it('creates a user and returns a token without the password', async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toEqual({
      id: expect.any(String),
      name: validUser.name,
      email: validUser.email,
    });
    expect(res.body.user.password).toBeUndefined();

    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET);
    expect(decoded.user.id).toBe(res.body.user.id);
  });

  it('stores a bcrypt hash rather than the plain password', async () => {
    await register();
    const stored = await User.findOne({ email: validUser.email });

    expect(stored.password).not.toBe(validUser.password);
    expect(stored.password).toMatch(/^\$2[aby]\$/);
  });

  it('rejects a duplicate email with 400', async () => {
    await register();
    const res = await register({ ...validUser, name: 'Alice Again' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User already exists');
    expect(await User.countDocuments()).toBe(1);
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(() => register());

  it('returns a token for valid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('rejects a wrong password with a generic 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: validUser.email, password: 'wrong-password' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid credentials');
    expect(res.body.token).toBeUndefined();
  });

  it('rejects an unknown email with the same generic 400', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: validUser.password });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid credentials');
  });
});

describe('auth middleware (GET /api/auth/me)', () => {
  it('returns the current user without the password for a valid token', async () => {
    const { body } = await register();
    const res = await request(app).get('/api/auth/me').set('x-auth-token', body.token);

    expect(res.status).toBe(200);
    expect(res.body._id).toBe(body.user.id);
    expect(res.body.email).toBe(validUser.email);
    expect(res.body.password).toBeUndefined();
  });

  it('returns 401 when no token is sent', async () => {
    const res = await request(app).get('/api/auth/me');

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('No token, authorization denied');
  });

  it('returns 401 for a malformed token', async () => {
    const res = await request(app).get('/api/auth/me').set('x-auth-token', 'not-a-jwt');

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Token is not valid');
  });

  it('returns 401 for a token signed with a different secret', async () => {
    const token = jwt.sign({ user: { id: '507f1f77bcf86cd799439011' } }, 'some-other-secret');
    const res = await request(app).get('/api/auth/me').set('x-auth-token', token);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Token is not valid');
  });

  it('returns 401 for an expired token', async () => {
    const token = jwt.sign(
      { user: { id: '507f1f77bcf86cd799439011' } },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    const res = await request(app).get('/api/auth/me').set('x-auth-token', token);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Token is not valid');
  });
});

const login = (body) => request(app).post('/api/auth/login').send(body);

describe('register input validation and normalization', () => {
  it('trims the name and trims and lowercases the email before storing', async () => {
    const res = await register({ name: '  Alice  ', email: '  Alice@Example.COM ', password: validUser.password });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Alice', email: 'alice@example.com' });
    const stored = await User.findById(res.body.user.id);
    expect(stored.name).toBe('Alice');
    expect(stored.email).toBe('alice@example.com');
  });

  it('treats emails that differ only in case or whitespace as the same account', async () => {
    await register();
    const res = await register({ ...validUser, email: ' ALICE@example.com' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User already exists');
    expect(await User.countDocuments()).toBe(1);
  });

  it('detects a duplicate of a legacy account stored with mixed case', async () => {
    await new User({ name: 'Legacy', email: 'Legacy@Example.com', password: 'whatever1' }).save();
    const res = await register({ ...validUser, email: 'legacy@example.com' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User already exists');
  });

  it('never stores fields other than name, email and password', async () => {
    const res = await register({ ...validUser, avatar: 'x', wishes: ['507f1f77bcf86cd799439011'], _id: '507f1f77bcf86cd799439012' });

    expect(res.status).toBe(201);
    const stored = await User.findById(res.body.user.id);
    expect(stored._id.toString()).not.toBe('507f1f77bcf86cd799439012');
    expect(stored.avatar).toBe('');
    expect(stored.wishes).toHaveLength(0);
  });

  it.each([
    ['missing name', { email: validUser.email, password: validUser.password }, 'name', 'Name is required'],
    ['blank name', { ...validUser, name: '   ' }, 'name', 'Name is required'],
    ['name too long', { ...validUser, name: 'a'.repeat(101) }, 'name', 'Name must be at most 100 characters'],
    ['control characters in name', { ...validUser, name: 'Al\nice' }, 'name', 'Name contains invalid characters'],
    ['missing email', { name: 'Alice', password: validUser.password }, 'email', 'Email is required'],
    ['malformed email', { ...validUser, email: 'not-an-email' }, 'email', 'Email must be a valid email address'],
    ['email too long', { ...validUser, email: `${'a'.repeat(250)}@example.com` }, 'email', 'Email must be a valid email address'],
    ['missing password', { name: 'Alice', email: validUser.email }, 'password', 'Password is required'],
    ['short password', { ...validUser, password: 'short' }, 'password', 'Password must be at least 8 characters'],
    // 25 three-byte characters = 75 bytes, over bcrypt's 72-byte limit
    ['password over 72 bytes', { ...validUser, password: '€'.repeat(25) }, 'password', 'Password must be at most 72 bytes'],
  ])('rejects %s with 400 and creates no user', async (_label, body, field, message) => {
    const res = await register(body);

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
    expect(res.body.errors).toEqual(expect.arrayContaining([{ field, message }]));
    expect(await User.countDocuments()).toBe(0);
  });

  it('reports every invalid field at once', async () => {
    const res = await register({ name: '', email: 'nope', password: 'x' });

    expect(res.status).toBe(400);
    expect(res.body.errors.map((e) => e.field)).toEqual(['name', 'email', 'password']);
  });

  it('rejects non-string values, including query operators', async () => {
    const res = await register({ name: { $gt: '' }, email: { $ne: null }, password: ['hunter22!'] });

    expect(res.status).toBe(400);
    expect(res.body.errors.map((e) => e.field)).toEqual(['name', 'email', 'password']);
    expect(await User.countDocuments()).toBe(0);
  });

  it('returns 400, not 500, when there is no JSON body', async () => {
    const res = await request(app).post('/api/auth/register');

    expect(res.status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });

  it('returns 400 when the body is a JSON array', async () => {
    const res = await request(app).post('/api/auth/register').send([validUser]);

    expect(res.status).toBe(400);
  });

  it('keeps leading and trailing spaces in passwords', async () => {
    await register({ ...validUser, password: '  spaced pass  ' });

    expect((await login({ email: validUser.email, password: '  spaced pass  ' })).status).toBe(200);
    expect((await login({ email: validUser.email, password: 'spaced pass' })).status).toBe(400);
  });

  it('allows exactly one of several concurrent registrations for the same email', async () => {
    await User.init(); // make sure the unique index exists
    const results = await Promise.all(
      [0, 1, 2, 3].map(() => register({ ...validUser, email: 'race@example.com' }))
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) {
      expect(r.status).toBe(400);
      expect(r.body.message).toBe('User already exists');
    }
    expect(await User.countDocuments({ email: 'race@example.com' })).toBe(1);
  });
});

describe('login input validation and normalization', () => {
  beforeEach(() => register());

  it('accepts the email in any case and with surrounding whitespace', async () => {
    const res = await login({ email: '  ALICE@Example.com ', password: validUser.password });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('lets a legacy account stored with mixed case sign in', async () => {
    await new User({ name: 'Legacy', email: 'Legacy@Example.com', password: 'legacy-pass' }).save();
    const res = await login({ email: 'legacy@example.com', password: 'legacy-pass' });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('Legacy@Example.com');
  });

  it('does not apply the registration password policy to existing accounts', async () => {
    await new User({ name: 'Old', email: 'old@example.com', password: 'abc' }).save();

    expect((await login({ email: 'old@example.com', password: 'abc' })).status).toBe(200);
  });

  it('rejects query-operator injection without a token', async () => {
    const res = await login({ email: { $ne: null }, password: { $ne: null } });

    expect(res.status).toBe(400);
    expect(res.body.token).toBeUndefined();
    expect(res.body.errors.map((e) => e.field)).toEqual(['email', 'password']);
  });

  it.each([
    ['no body', undefined],
    ['missing password', { email: validUser.email }],
    ['malformed email', { email: 'alice', password: validUser.password }],
    ['oversized password', { email: validUser.email, password: 'x'.repeat(1025) }],
  ])('returns 400 for %s', async (_label, body) => {
    const req = request(app).post('/api/auth/login');
    const res = await (body ? req.send(body) : req);

    expect(res.status).toBe(400);
    expect(res.body.token).toBeUndefined();
  });
});

describe('brute-force rate limiting', () => {
  const wrong = { email: validUser.email, password: 'wrong-password' };

  it('locks an account after 5 failed logins, even for the right password', async () => {
    await register();
    for (let i = 0; i < 5; i += 1) {
      expect((await login(wrong)).status).toBe(400);
    }

    const res = await login({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(429);
    expect(res.body.message).toBe('Too many login attempts. Please try again later.');
    expect(res.body.token).toBeUndefined();
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it('counts failures against the normalized email', async () => {
    await register();
    for (const email of ['alice@example.com', 'ALICE@example.com', ' Alice@Example.com ', 'alice@EXAMPLE.com', 'aLiCe@example.com']) {
      await login({ email, password: 'wrong-password' });
    }

    expect((await login({ email: validUser.email, password: validUser.password })).status).toBe(429);
  });

  it('does not lock other accounts', async () => {
    await register();
    await register({ name: 'Bob', email: 'bob@example.com', password: 'bob-password' });
    for (let i = 0; i < 5; i += 1) await login(wrong);

    expect((await login({ email: 'bob@example.com', password: 'bob-password' })).status).toBe(200);
  });

  it('resets the failure count after a successful login', async () => {
    await register();
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 4; i += 1) expect((await login(wrong)).status).toBe(400);
      expect((await login({ email: validUser.email, password: validUser.password })).status).toBe(200);
    }
  });

  it('responds identically for unknown accounts, so lockouts do not reveal which emails exist', async () => {
    const ghost = { email: 'ghost@example.com', password: 'whatever-pass' };
    for (let i = 0; i < 5; i += 1) {
      const res = await login(ghost);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Invalid credentials');
    }

    const res = await login(ghost);
    expect(res.status).toBe(429);
    expect(res.body.message).toBe('Too many login attempts. Please try again later.');
  });

  it('limits login attempts per IP to 20 per window across all accounts', async () => {
    await register();
    // Spread attempts across accounts so the per-account limit never triggers.
    for (let i = 0; i < 20; i += 1) {
      const res = await login({ email: `user${i}@example.com`, password: 'wrong-password' });
      expect(res.status).toBe(400);
    }

    const res = await login({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('counts malformed login requests against the IP limit', async () => {
    for (let i = 0; i < 20; i += 1) {
      expect((await login({ email: 'bad', password: '' })).status).toBe(400);
    }

    expect((await login({ email: 'bad', password: '' })).status).toBe(429);
  });

  it('limits registrations per IP to 10 per window', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await register({ ...validUser, email: `user${i}@example.com` });
      expect(res.status).toBe(201);
    }

    const res = await register({ ...validUser, email: 'one-more@example.com' });

    expect(res.status).toBe(429);
    expect(res.body.message).toBe('Too many accounts created from this address. Please try again later.');
    expect(res.headers['retry-after']).toBeDefined();
    expect(await User.countDocuments()).toBe(10);
  });

  it('keeps login and registration limits separate', async () => {
    for (let i = 0; i < 10; i += 1) await register({ ...validUser, email: `user${i}@example.com` });

    expect((await login({ email: 'user0@example.com', password: validUser.password })).status).toBe(200);
  });
});

describe('JWT secret handling', () => {
  const ORIGINAL = process.env.JWT_SECRET;
  afterEach(() => {
    process.env.JWT_SECRET = ORIGINAL;
  });

  const silenced = async (fn) => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      return await fn();
    } finally {
      spy.mockRestore();
    }
  };

  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['whitespace only', '   '],
  ])('refuses to register when the secret is %s, without creating the account', async (_label, value) => {
    if (value === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = value;

    const res = await silenced(() => register());

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'An internal server error occurred' });
    expect(await User.countDocuments()).toBe(0);
  });

  it('refuses to log in when the secret is missing', async () => {
    await register();
    delete process.env.JWT_SECRET;

    const res = await silenced(() => login({ email: validUser.email, password: validUser.password }));

    expect(res.status).toBe(500);
    expect(res.body.token).toBeUndefined();
  });

  it('reports a missing secret as a server error, not an invalid token', async () => {
    const { body } = await register();
    delete process.env.JWT_SECRET;

    const res = await silenced(() => request(app).get('/api/auth/me').set('x-auth-token', body.token));

    expect(res.status).toBe(500);
  });

  it('reports a missing secret as a server error on public routes that accept a token', async () => {
    const { body } = await register();
    delete process.env.JWT_SECRET;

    const res = await silenced(() => request(app).get('/api/wishes').set('x-auth-token', body.token));

    expect(res.status).toBe(500);
  });

  it('still serves public routes without a token when the secret is missing', async () => {
    delete process.env.JWT_SECRET;

    const res = await request(app).get('/api/wishes');

    expect(res.status).toBe(200);
  });

  it('signs tokens with HS256', async () => {
    const { body } = await register();

    expect(jwt.decode(body.token, { complete: true }).header.alg).toBe('HS256');
  });

  it('rejects a token signed with a different algorithm, even with the right secret', async () => {
    const { body } = await register();
    const token = jwt.sign({ user: { id: body.user.id } }, process.env.JWT_SECRET, { algorithm: 'HS512' });

    const res = await request(app).get('/api/auth/me').set('x-auth-token', token);

    expect(res.status).toBe(401);
  });

  it('rejects an unsigned ("none") token', async () => {
    const { body } = await register();
    const token = jwt.sign({ user: { id: body.user.id } }, null, { algorithm: 'none' });

    const res = await request(app).get('/api/auth/me').set('x-auth-token', token);

    expect(res.status).toBe(401);
  });

  it('rejects a validly signed token that has no user id', async () => {
    const token = jwt.sign({ sub: 'someone' }, process.env.JWT_SECRET);

    const res = await request(app).get('/api/auth/me').set('x-auth-token', token);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Token is not valid');
  });
});

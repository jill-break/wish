const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../app');
const User = require('../models/User');
const db = require('./helpers/db');

process.env.JWT_SECRET = 'test-secret';

const validUser = { name: 'Alice', email: 'alice@example.com', password: 'hunter22' };

beforeAll(db.connect);
afterEach(db.clear);
afterAll(db.disconnect);

const register = (body = validUser) => request(app).post('/api/auth/register').send(body);
const login = (body) => request(app).post('/api/auth/login').send(body);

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

describe('POST /api/auth/register input validation', () => {
  it('trims the name and lower-cases and trims the email before saving', async () => {
    const res = await register({ name: '  Alice  ', email: '  Alice@Example.COM ', password: 'hunter22' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Alice', email: 'alice@example.com' });

    const stored = await User.findOne({});
    expect(stored.name).toBe('Alice');
    expect(stored.email).toBe('alice@example.com');
  });

  it('treats emails that differ only by case or padding as the same account', async () => {
    await register();
    const res = await register({ ...validUser, email: ' ALICE@example.com ' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User already exists');
    expect(await User.countDocuments()).toBe(1);
  });

  it('does not duplicate an account stored with a mixed-case email before normalization existed', async () => {
    await User.create({ name: 'Old', email: 'Legacy@Example.com', password: 'hunter22' });

    const res = await register({ ...validUser, email: 'legacy@example.com' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User already exists');
    expect(await User.countDocuments()).toBe(1);
  });

  it('does not store the password with surrounding whitespace removed', async () => {
    await register({ ...validUser, password: '  spaced pw  ' });

    expect((await login({ email: validUser.email, password: '  spaced pw  ' })).status).toBe(200);
    expect((await login({ email: validUser.email, password: 'spaced pw' })).status).toBe(400);
  });

  it.each([
    ['missing name', { name: undefined }, 'name', 'Name is required'],
    ['blank name', { name: '   ' }, 'name', 'Name is required'],
    ['non-string name', { name: { $gt: '' } }, 'name', 'Name is required'],
    ['over-long name', { name: 'a'.repeat(101) }, 'name', 'Name must be at most 100 characters'],
    ['missing email', { email: undefined }, 'email', 'Email is required'],
    ['non-string email', { email: { $gt: '' } }, 'email', 'Email is required'],
    ['array email', { email: ['alice@example.com'] }, 'email', 'Email is required'],
    ['email without @', { email: 'alice.example.com' }, 'email', 'Email is not valid'],
    ['email without domain dot', { email: 'alice@example' }, 'email', 'Email is not valid'],
    ['email with inner space', { email: 'ali ce@example.com' }, 'email', 'Email is not valid'],
    ['over-long email', { email: `${'a'.repeat(250)}@example.com` }, 'email', 'Email is not valid'],
    ['missing password', { password: undefined }, 'password', 'Password is required'],
    ['non-string password', { password: 12345678 }, 'password', 'Password is required'],
    ['short password', { password: 'short7!' }, 'password', 'Password must be at least 8 characters'],
    ['password over 72 bytes', { password: 'a'.repeat(73) }, 'password', 'Password must be at most 72 bytes'],
    ['multi-byte password over 72 bytes', { password: 'é'.repeat(37) }, 'password', 'Password must be at most 72 bytes'],
  ])('rejects %s with 400 and creates no user', async (_label, override, field, message) => {
    const res = await register({ ...validUser, ...override });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
    expect(res.body.errors).toEqual({ [field]: message });
    expect(res.body.token).toBeUndefined();
    expect(await User.countDocuments()).toBe(0);
  });

  it('accepts a password of exactly 72 bytes', async () => {
    const res = await register({ ...validUser, password: 'a'.repeat(72) });

    expect(res.status).toBe(201);
  });

  it('reports every invalid field at once', async () => {
    const res = await register({ name: '', email: 'nope', password: '123' });

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['email', 'name', 'password']);
  });

  it('returns 400 rather than crashing when no body is sent', async () => {
    const res = await request(app).post('/api/auth/register');

    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual(['email', 'name', 'password']);
  });

  it('answers 400 when the unique index rejects a registration that raced past the lookup', async () => {
    await register();
    const lookup = jest.spyOn(User, 'findOne').mockReturnValueOnce({ collation: async () => null });

    const res = await register({ ...validUser, name: 'Racer' });

    lookup.mockRestore();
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

describe('POST /api/auth/login input validation', () => {
  beforeEach(() => register());

  it('accepts the email in any case and with surrounding whitespace', async () => {
    const res = await login({ email: '  ALICE@Example.com ', password: validUser.password });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(validUser.email);
  });

  it('still signs in an account stored with a mixed-case email before normalization existed', async () => {
    await User.create({ name: 'Old', email: 'Legacy@Example.com', password: 'short' });

    const res = await login({ email: 'legacy@example.com', password: 'short' });

    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('Old');
  });

  it('does not trim the password', async () => {
    const res = await login({ email: validUser.email, password: ` ${validUser.password} ` });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid credentials');
  });

  it.each([
    ['missing email', { password: 'hunter22' }],
    ['missing password', { email: 'alice@example.com' }],
    ['blank email', { email: '   ', password: 'hunter22' }],
    ['empty password', { email: 'alice@example.com', password: '' }],
    ['query-operator email', { email: { $gt: '' }, password: 'hunter22' }],
    ['query-operator password', { email: 'alice@example.com', password: { $ne: null } }],
    ['array email', { email: ['alice@example.com'], password: 'hunter22' }],
    ['numeric password', { email: 'alice@example.com', password: 12345678 }],
    ['over-long email', { email: `${'a'.repeat(250)}@example.com`, password: 'hunter22' }],
    ['over-long password', { email: 'alice@example.com', password: 'a'.repeat(1025) }],
  ])('rejects %s with 400 before touching the database', async (_label, body) => {
    const lookup = jest.spyOn(User, 'findOne');

    const res = await login(body);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Email and password are required' });
    expect(lookup).not.toHaveBeenCalled();
    lookup.mockRestore();
  });

  it('returns 400 rather than crashing when no body is sent', async () => {
    const res = await request(app).post('/api/auth/login');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Email and password are required' });
  });
});

describe('auth rate limiting', () => {
  const badLogin = () => login({ email: validUser.email, password: 'wrong-password' });

  it('blocks login after 10 failed attempts, even with the right password', async () => {
    await register();
    for (let i = 0; i < 10; i++) {
      expect((await badLogin()).status).toBe(400);
    }

    const blocked = await badLogin();
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ message: 'Too many failed login attempts, please try again later' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(15 * 60);

    const correct = await login({ email: validUser.email, password: validUser.password });
    expect(correct.status).toBe(429);
    expect(correct.body.token).toBeUndefined();
  });

  it('counts malformed login requests and unknown emails as failures', async () => {
    for (let i = 0; i < 5; i++) await login({ email: { $gt: '' }, password: 'x' });
    for (let i = 0; i < 5; i++) await login({ email: `nobody${i}@example.com`, password: 'whatever1' });

    expect((await badLogin()).status).toBe(429);
  });

  it('does not count successful logins', async () => {
    await register();
    for (let i = 0; i < 12; i++) {
      const res = await login({ email: validUser.email, password: validUser.password });
      expect(res.status).toBe(200);
    }
  });

  it('does not check the password once blocked', async () => {
    await register();
    for (let i = 0; i < 10; i++) await badLogin();
    const lookup = jest.spyOn(User, 'findOne');

    await login({ email: validUser.email, password: validUser.password });

    expect(lookup).not.toHaveBeenCalled();
    lookup.mockRestore();
  });

  it('blocks registration after 20 attempts and creates no further accounts', async () => {
    for (let i = 0; i < 20; i++) {
      expect((await register({ name: 'x' })).status).toBe(400);
    }

    const blocked = await register();
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ message: 'Too many registration attempts, please try again later' });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(await User.countDocuments()).toBe(0);
  });

  it('keeps separate allowances for login and registration', async () => {
    await register();
    for (let i = 0; i < 10; i++) await badLogin();
    expect((await badLogin()).status).toBe(429);

    const res = await register({ ...validUser, email: 'bob@example.com' });
    expect(res.status).toBe(201);
  });

  it('does not rate limit GET /api/auth/me', async () => {
    const { body } = await register();
    for (let i = 0; i < 25; i++) {
      const res = await request(app).get('/api/auth/me').set('x-auth-token', body.token);
      expect(res.status).toBe(200);
    }
  });
});

describe('when JWT_SECRET is missing at request time', () => {
  let log;

  beforeEach(() => {
    log = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.JWT_SECRET = 'test-secret';
    log.mockRestore();
  });

  it('refuses to register and does not leave an account behind', async () => {
    delete process.env.JWT_SECRET;

    const res = await register();

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'An internal server error occurred' });
    expect(await User.countDocuments()).toBe(0);
  });

  it('refuses to log in rather than signing with a fallback', async () => {
    await register();
    delete process.env.JWT_SECRET;

    const res = await login({ email: validUser.email, password: validUser.password });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'An internal server error occurred' });
    expect(res.body.token).toBeUndefined();
  });

  it('answers 500, not 401, on protected routes', async () => {
    const { body } = await register();
    delete process.env.JWT_SECRET;

    const res = await request(app).get('/api/auth/me').set('x-auth-token', body.token);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'An internal server error occurred' });
  });

  it('never accepts an unsigned token', async () => {
    const { body } = await register();
    delete process.env.JWT_SECRET;
    const unsigned = jwt.sign({ user: { id: body.user.id } }, '', { algorithm: 'none' });

    const res = await request(app).get('/api/auth/me').set('x-auth-token', unsigned);

    expect(res.status).toBe(500);
  });

  it('treats the caller as anonymous on optionally-authenticated routes', async () => {
    const { body } = await register();
    delete process.env.JWT_SECRET;

    const res = await request(app).get('/api/wishes').set('x-auth-token', body.token);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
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

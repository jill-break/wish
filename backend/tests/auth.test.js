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

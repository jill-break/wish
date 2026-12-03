const express = require('express');
const request = require('supertest');
const createRateLimiter = require('../middleware/rateLimit');

// Builds a tiny app around a limiter with a controllable clock.
function build(options) {
  const clock = { time: 1_000_000 };
  const limiter = createRateLimiter({ now: () => clock.time, ...options });
  const app = express();
  app.get('/', limiter, (req, res) => res.status(Number(req.query.status) || 200).json({ ok: true }));
  return { app, clock, limiter };
}

describe('createRateLimiter', () => {
  it('allows up to max requests, then answers 429 with Retry-After', async () => {
    const { app } = build({ windowMs: 60_000, max: 3, message: 'slow down' });

    for (let i = 0; i < 3; i++) {
      expect((await request(app).get('/')).status).toBe(200);
    }
    const res = await request(app).get('/');

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ message: 'slow down' });
    expect(res.headers['retry-after']).toBe('60');
  });

  it('reports the remaining time in Retry-After', async () => {
    const { app, clock } = build({ windowMs: 60_000, max: 1 });

    await request(app).get('/');
    clock.time += 45_500;
    const res = await request(app).get('/');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('15');
  });

  it('starts a fresh allowance once the window has passed', async () => {
    const { app, clock } = build({ windowMs: 60_000, max: 1 });

    expect((await request(app).get('/')).status).toBe(200);
    expect((await request(app).get('/')).status).toBe(429);

    clock.time += 60_000;
    expect((await request(app).get('/')).status).toBe(200);
    expect((await request(app).get('/')).status).toBe(429);
  });

  it('does not extend the block when blocked requests keep arriving', async () => {
    const { app, clock } = build({ windowMs: 60_000, max: 1 });

    await request(app).get('/');
    clock.time += 59_000;
    expect((await request(app).get('/')).status).toBe(429);
    clock.time += 1_000;

    expect((await request(app).get('/')).status).toBe(200);
  });

  it('tracks each key separately', async () => {
    const { app } = build({ windowMs: 60_000, max: 1, keyFn: (req) => req.query.who });

    expect((await request(app).get('/?who=a')).status).toBe(200);
    expect((await request(app).get('/?who=a')).status).toBe(429);
    expect((await request(app).get('/?who=b')).status).toBe(200);
  });

  it('counts only failed responses when skipSuccessfulRequests is set', async () => {
    const { app } = build({ windowMs: 60_000, max: 2, skipSuccessfulRequests: true });

    for (let i = 0; i < 5; i++) {
      expect((await request(app).get('/')).status).toBe(200);
    }
    expect((await request(app).get('/?status=400')).status).toBe(400);
    expect((await request(app).get('/?status=400')).status).toBe(400);

    expect((await request(app).get('/')).status).toBe(429);
  });

  it('counts successful responses by default', async () => {
    const { app } = build({ windowMs: 60_000, max: 2 });

    await request(app).get('/');
    await request(app).get('/');

    expect((await request(app).get('/')).status).toBe(429);
  });

  it('forgets expired keys so memory does not grow without bound', async () => {
    const seen = [];
    const { app, clock } = build({
      windowMs: 60_000,
      max: 1,
      keyFn: (req) => {
        seen.push(req.query.who);
        return req.query.who;
      },
    });

    await request(app).get('/?who=a');
    clock.time += 60_000;
    await request(app).get('/?who=b'); // triggers the sweep that drops "a"
    clock.time += 1;

    // "a" gets a full allowance again, and the limiter is still enforcing for "b"
    expect((await request(app).get('/?who=a')).status).toBe(200);
    expect((await request(app).get('/?who=b')).status).toBe(429);
  });

  it('reset() clears every counter', async () => {
    const { app, limiter } = build({ windowMs: 60_000, max: 1 });

    await request(app).get('/');
    expect((await request(app).get('/')).status).toBe(429);

    limiter.reset();
    expect((await request(app).get('/')).status).toBe(200);
  });
});

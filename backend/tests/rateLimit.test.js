const { createRateLimiter } = require('../middleware/rateLimit');

// Pure unit tests with a fake clock; no database needed.
function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

describe('createRateLimiter', () => {
  it('allows `max` hits per window, then reports seconds until the window resets', () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ windowMs: 60_000, max: 3, now: clock.now });

    for (let i = 0; i < 3; i += 1) {
      expect(limiter.retryAfter('ip')).toBe(0);
      limiter.hit('ip');
    }
    expect(limiter.retryAfter('ip')).toBe(60);

    clock.advance(45_500);
    expect(limiter.retryAfter('ip')).toBe(15);
  });

  it('lets the key through again once the window has passed', () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1, now: clock.now });
    limiter.hit('ip');
    expect(limiter.retryAfter('ip')).toBeGreaterThan(0);

    clock.advance(60_000);
    expect(limiter.retryAfter('ip')).toBe(0);
  });

  it('tracks keys independently', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
    limiter.hit('a');

    expect(limiter.retryAfter('a')).toBeGreaterThan(0);
    expect(limiter.retryAfter('b')).toBe(0);
  });

  it('reset() clears a single key', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
    limiter.hit('a');
    limiter.hit('b');
    limiter.reset('a');

    expect(limiter.retryAfter('a')).toBe(0);
    expect(limiter.retryAfter('b')).toBeGreaterThan(0);
  });

  it('never reports less than one second while blocked', () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ windowMs: 1_000, max: 1, now: clock.now });
    limiter.hit('ip');
    clock.advance(999);

    expect(limiter.retryAfter('ip')).toBe(1);
  });

  it('keeps memory bounded by dropping expired windows first, then the oldest keys', () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ windowMs: 1_000, max: 1, maxKeys: 3, now: clock.now });
    limiter.hit('old-1');
    limiter.hit('old-2');
    clock.advance(1_000); // both expire
    limiter.hit('k1');
    expect(limiter.size).toBe(3);

    limiter.hit('k2'); // full: expired keys are pruned
    expect(limiter.size).toBe(2);

    limiter.hit('k3');
    limiter.hit('k4'); // full with live keys: oldest (k1) is evicted
    expect(limiter.size).toBe(3);
    expect(limiter.retryAfter('k1')).toBe(0);
    expect(limiter.retryAfter('k4')).toBeGreaterThan(0);
  });
});

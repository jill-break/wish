// Lightweight in-memory, fixed-window rate limiter. No external dependencies.
//
// Counters live in this process only: they reset on restart and are not shared
// between instances. That is enough to slow down password guessing against a
// single-instance deployment; use a shared store if the app is ever scaled out.
function createRateLimiter({
  windowMs,
  max,
  message = 'Too many requests, please try again later',
  keyFn = (req) => req.ip,
  // When true, requests that end with a status below 400 are not counted,
  // so only failures use up the allowance.
  skipSuccessfulRequests = false,
  now = Date.now,
}) {
  const hits = new Map(); // key -> { count, resetAt }
  let lastSweep = now();

  // Drop expired entries so the map cannot grow without bound.
  const sweep = (time) => {
    if (time - lastSweep < windowMs) return;
    lastSweep = time;
    for (const [key, entry] of hits) {
      if (entry.resetAt <= time) hits.delete(key);
    }
  };

  const limiter = (req, res, next) => {
    const time = now();
    sweep(time);

    const key = keyFn(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= time) {
      entry = { count: 0, resetAt: time + windowMs };
      hits.set(key, entry);
    }

    if (entry.count >= max) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - time) / 1000))));
      return res.status(429).json({ message });
    }

    entry.count += 1;

    if (skipSuccessfulRequests) {
      res.once('finish', () => {
        if (res.statusCode < 400 && hits.get(key) === entry && entry.count > 0) {
          entry.count -= 1;
        }
      });
    }

    next();
  };

  limiter.reset = () => hits.clear();

  return limiter;
}

module.exports = createRateLimiter;

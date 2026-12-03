// Lightweight in-memory, fixed-window rate limiting for brute-force protection.
//
// State lives in this process only: it resets on restart and is not shared
// between instances. That is enough for a single-node deployment; use a shared
// store (e.g. Redis) if the backend is ever scaled out.

const registry = new Set();

function createRateLimiter({ windowMs, max, maxKeys = 10000, now = Date.now }) {
  const hits = new Map(); // key -> { count, resetAt }

  function current(key) {
    const entry = hits.get(key);
    if (entry && entry.resetAt <= now()) {
      hits.delete(key);
      return undefined;
    }
    return entry;
  }

  // Keeps memory bounded: drop expired windows, then the oldest keys if needed.
  function makeRoom() {
    const t = now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= t) hits.delete(key);
    }
    while (hits.size >= maxKeys) {
      hits.delete(hits.keys().next().value);
    }
  }

  const limiter = {
    // Seconds until `key` may try again, or 0 if it is under the limit.
    retryAfter(key) {
      const entry = current(key);
      if (!entry || entry.count < max) return 0;
      return Math.max(1, Math.ceil((entry.resetAt - now()) / 1000));
    },

    hit(key) {
      let entry = current(key);
      if (!entry) {
        if (hits.size >= maxKeys) makeRoom();
        entry = { count: 0, resetAt: now() + windowMs };
        hits.set(key, entry);
      }
      entry.count += 1;
    },

    reset(key) {
      hits.delete(key);
    },

    clear() {
      hits.clear();
    },

    get size() {
      return hits.size;
    },
  };

  registry.add(limiter);
  return limiter;
}

function tooManyRequests(res, retryAfterSeconds, message) {
  res.set('Retry-After', String(retryAfterSeconds));
  return res.status(429).json({ message });
}

// Middleware that counts every request per client IP and rejects with 429
// once the limit for the current window is reached.
function limitByIp(limiter, message) {
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const wait = limiter.retryAfter(key);
    if (wait) return tooManyRequests(res, wait, message);
    limiter.hit(key);
    next();
  };
}

// Clears every limiter's state (used between tests).
function resetAllRateLimits() {
  for (const limiter of registry) limiter.clear();
}

module.exports = { createRateLimiter, limitByIp, tooManyRequests, resetAllRateLimits };

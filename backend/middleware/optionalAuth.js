const jwt = require('jsonwebtoken');

// Like `auth`, but never rejects the request. If a valid token is present,
// `req.user` is set; otherwise the request continues as anonymous. Used by
// public endpoints that reveal extra fields to the right signed-in users.
// An invalid or expired token is treated as anonymous so a stale token
// can't break a public page.
const optionalAuth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded.user;
  } catch {
    req.user = undefined;
  }
  next();
};

module.exports = optionalAuth;

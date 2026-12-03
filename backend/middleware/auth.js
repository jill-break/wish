const { getJwtSecret, verifyToken } = require('../config/jwt');

// A missing secret is a server fault, not a bad token: report it as a 500
// instead of telling every client their token is invalid.
function misconfigured(res, err) {
  console.error('Auth configuration error:', err.message);
  return res.status(500).json({ message: 'An internal server error occurred' });
}

const auth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (!token) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    return misconfigured(res, err);
  }

  try {
    req.user = verifyToken(token, secret);
    next();
  } catch (err) {
    res.status(401).json({ message: 'Token is not valid' });
  }
};

// For public routes that show extra data to signed-in users: sets req.user
// when a valid token is supplied, and otherwise continues as an anonymous
// request (a missing, malformed or expired token never grants anything).
auth.optional = (req, res, next) => {
  req.user = null;
  const token = req.header('x-auth-token');
  if (!token) return next();

  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    return misconfigured(res, err);
  }

  try {
    req.user = verifyToken(token, secret);
  } catch (err) {
    // Treat as anonymous
  }
  next();
};

module.exports = auth;

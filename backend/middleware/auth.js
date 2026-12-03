const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../config');

const auth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (!token) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  // A missing secret is a server misconfiguration, not a bad token: report it
  // as a 500 instead of telling the client their token is invalid.
  let secret;
  try {
    secret = getJwtSecret();
  } catch (err) {
    console.error('Auth configuration error:', err.message);
    return res.status(500).json({ message: 'An internal server error occurred' });
  }

  try {
    const decoded = jwt.verify(token, secret);
    req.user = decoded.user;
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
  if (token) {
    try {
      req.user = jwt.verify(token, getJwtSecret()).user || null;
    } catch (err) {
      // Treat as anonymous
    }
  }
  next();
};

module.exports = auth;

const jwt = require('jsonwebtoken');

const auth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (!token) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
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
      req.user = jwt.verify(token, process.env.JWT_SECRET).user || null;
    } catch (err) {
      // Treat as anonymous
    }
  }
  next();
};

module.exports = auth;

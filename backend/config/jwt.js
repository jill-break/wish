const jwt = require('jsonwebtoken');

// Pin the algorithm so a token signed with any other HMAC variant (or "none")
// is rejected, rather than accepting whatever the token header claims.
const ALGORITHM = 'HS256';
const TOKEN_TTL = '1d';

// Returns the signing secret, or throws if it is missing or blank. There is
// deliberately no default: a guessable fallback would let anyone forge tokens.
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new Error('JWT_SECRET is not set; refusing to sign or verify tokens without a secret');
  }
  return secret;
}

function signToken(userId) {
  return jwt.sign({ user: { id: String(userId) } }, getJwtSecret(), {
    algorithm: ALGORITHM,
    expiresIn: TOKEN_TTL,
  });
}

// Verifies a token and returns its user claim. Throws on any invalid token,
// including one without a user id.
function verifyToken(token, secret = getJwtSecret()) {
  const decoded = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
  if (!decoded || !decoded.user || !decoded.user.id) {
    throw new jwt.JsonWebTokenError('token has no user id');
  }
  return decoded.user;
}

module.exports = { ALGORITHM, getJwtSecret, signToken, verifyToken };

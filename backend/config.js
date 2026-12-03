// Returns the JWT signing secret, or throws if it is not configured.
// There is deliberately no default: a guessable fallback secret would let
// anyone forge tokens for any user.
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== 'string' || secret.trim() === '') {
    throw new Error('JWT_SECRET environment variable is not set');
  }
  return secret;
}

module.exports = { getJwtSecret };

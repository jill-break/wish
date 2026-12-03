const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();
const User = require('../models/User');
const auth = require('../middleware/auth');
const { getJwtSecret, signToken } = require('../config/jwt');
const { validateRegister, validateLogin } = require('../validation/auth');
const { createRateLimiter, limitByIp, tooManyRequests } = require('../middleware/rateLimit');

const MINUTE = 60 * 1000;

// Brute-force protection. Per-IP limits cap how fast one client can guess;
// the per-account limit stops guessing one account's password from many IPs.
const limiters = {
  loginByIp: createRateLimiter({ windowMs: 15 * MINUTE, max: 20 }),
  loginFailuresByAccount: createRateLimiter({ windowMs: 15 * MINUTE, max: 5 }),
  registerByIp: createRateLimiter({ windowMs: 60 * MINUTE, max: 10 }),
};

const TOO_MANY_LOGINS = 'Too many login attempts. Please try again later.';
const TOO_MANY_REGISTRATIONS = 'Too many accounts created from this address. Please try again later.';

// Emails are stored lowercase from now on, but accounts created earlier may
// have mixed case; a case-insensitive collation finds those too.
const EMAIL_COLLATION = { locale: 'en', strength: 2 };
const findByEmail = (email) => User.findOne({ email }).collation(EMAIL_COLLATION);

// Compared against when the email is unknown, so a missing account takes as
// long to reject as a wrong password and response time does not reveal which.
const DUMMY_HASH = bcrypt.hashSync('timing-equalisation-placeholder', 10);

function badRequest(res, errors) {
  return res.status(400).json({ message: errors[0].message, errors });
}

function userResponse(user) {
  return { id: user._id, name: user.name, email: user.email };
}

// Register User
router.post('/register', limitByIp(limiters.registerByIp, TOO_MANY_REGISTRATIONS), async (req, res) => {
  const { value, errors } = validateRegister(req);
  if (errors.length) return badRequest(res, errors);

  try {
    // Fail before creating the account if tokens cannot be issued.
    getJwtSecret();

    if (await findByEmail(value.email)) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const user = new User(value);
    await user.save();

    res.status(201).json({ token: signToken(user._id), user: userResponse(user) });
  } catch (err) {
    // Lost a race with a concurrent registration for the same email.
    if (err && err.code === 11000) {
      return res.status(400).json({ message: 'User already exists' });
    }
    console.error('API Error:', err.message);
    res.status(500).json({ message: 'An internal server error occurred' });
  }
});

// Login User
router.post('/login', limitByIp(limiters.loginByIp, TOO_MANY_LOGINS), async (req, res) => {
  const { value, errors } = validateLogin(req);
  if (errors.length) return badRequest(res, errors);

  const accountKey = value.email;
  const wait = limiters.loginFailuresByAccount.retryAfter(accountKey);
  // Same response whether or not the account exists, so lockouts reveal nothing.
  if (wait) return tooManyRequests(res, wait, TOO_MANY_LOGINS);

  try {
    getJwtSecret();

    const user = await findByEmail(value.email);
    const isMatch = await bcrypt.compare(value.password, user ? user.password : DUMMY_HASH);

    if (!user || !isMatch) {
      limiters.loginFailuresByAccount.hit(accountKey);
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    limiters.loginFailuresByAccount.reset(accountKey);
    res.json({ token: signToken(user._id), user: userResponse(user) });
  } catch (err) {
    console.error('API Error:', err.message);
    res.status(500).json({ message: 'An internal server error occurred' });
  }
});

// Get User Data
router.get('/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    res.json(user);
  } catch (err) {
    console.error('API Error:', err.message);
    res.status(500).json({ message: 'An internal server error occurred' });
  }
});

module.exports = router;

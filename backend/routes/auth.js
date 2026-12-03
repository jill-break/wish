const express = require('express');
const router = express.Router();
const User = require('../models/User');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const auth = require('../middleware/auth');
const createRateLimiter = require('../middleware/rateLimit');
const { getJwtSecret } = require('../config');

const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
const PASSWORD_MIN_LENGTH = 8;
// bcrypt only hashes the first 72 bytes; anything longer would be silently ignored.
const PASSWORD_MAX_BYTES = 72;
// Upper bound on what login will even try to compare.
const LOGIN_PASSWORD_MAX_LENGTH = 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Brute-force protection, per client IP.
// Login: only failed attempts count, so signing in normally never locks anyone out.
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  message: 'Too many failed login attempts, please try again later',
});
// Register: every attempt counts, which also caps bulk account creation.
const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many registration attempts, please try again later',
});

const normalizeEmail = (email) => email.trim().toLowerCase();

// Returns { value } with normalized fields, or { errors } keyed by field.
// Requiring strings also blocks query-operator objects such as { "$gt": "" }.
function validateRegistration(body) {
  const { name, email, password } = body || {};
  const errors = {};
  const value = {};

  if (typeof name !== 'string' || name.trim() === '') {
    errors.name = 'Name is required';
  } else if (name.trim().length > NAME_MAX_LENGTH) {
    errors.name = `Name must be at most ${NAME_MAX_LENGTH} characters`;
  } else {
    value.name = name.trim();
  }

  if (typeof email !== 'string' || email.trim() === '') {
    errors.email = 'Email is required';
  } else if (email.trim().length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email.trim())) {
    errors.email = 'Email is not valid';
  } else {
    value.email = normalizeEmail(email);
  }

  if (typeof password !== 'string' || password === '') {
    errors.password = 'Password is required';
  } else if (password.length < PASSWORD_MIN_LENGTH) {
    errors.password = `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  } else if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    errors.password = `Password must be at most ${PASSWORD_MAX_BYTES} bytes`;
  } else {
    value.password = password;
  }

  return Object.keys(errors).length ? { errors } : { value };
}

// Login only checks shape: the password rules above must not lock out
// accounts created before they existed.
function validateLogin(body) {
  const { email, password } = body || {};
  if (
    typeof email !== 'string' ||
    typeof password !== 'string' ||
    email.trim() === '' ||
    password === '' ||
    email.length > EMAIL_MAX_LENGTH ||
    password.length > LOGIN_PASSWORD_MAX_LENGTH
  ) {
    return null;
  }
  return { email: normalizeEmail(email), password };
}

// Case-insensitive match, so accounts stored with mixed-case emails before
// normalization was introduced can still sign in and cannot be duplicated.
const findUserByEmail = (email) =>
  User.findOne({ email }).collation({ locale: 'en', strength: 2 });

const signToken = (user) =>
  jwt.sign({ user: { id: user._id } }, getJwtSecret(), { expiresIn: '1d' });

// Register User
router.post('/register', registerLimiter, async (req, res) => {
  const { errors, value } = validateRegistration(req.body);
  if (errors) {
    return res.status(400).json({ message: Object.values(errors)[0], errors });
  }

  try {
    getJwtSecret(); // Fail before creating an account we could not issue a token for

    let user = await findUserByEmail(value.email);
    if (user) return res.status(400).json({ message: 'User already exists' });

    user = new User(value);
    await user.save();

    const token = signToken(user);
    res.status(201).json({ token, user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) {
    // Two simultaneous registrations for one email: the unique index rejects the loser
    if (err.code === 11000) return res.status(400).json({ message: 'User already exists' });
    console.error('API Error:', err.message);
    res.status(500).json({ message: 'An internal server error occurred' });
  }
});

// Login User
router.post('/login', loginLimiter, async (req, res) => {
  const credentials = validateLogin(req.body);
  if (!credentials) {
    return res.status(400).json({ message: 'Email and password are required' });
  }

  try {
    const user = await findUserByEmail(credentials.email);
    if (!user) return res.status(400).json({ message: 'Invalid credentials' });

    const isMatch = await bcrypt.compare(credentials.password, user.password);
    if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });

    const token = signToken(user);
    res.json({ token, user: { id: user._id, name: user.name, email: user.email } });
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

// Exposed so tests can start each case with a fresh allowance.
router.resetRateLimits = () => {
  loginLimiter.reset();
  registerLimiter.reset();
};

module.exports = router;

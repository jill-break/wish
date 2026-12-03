// Validation and normalization for the register and login request bodies.
// Each validator returns { value, errors }: `value` holds only the expected
// fields, normalized; `errors` is a list of { field, message }.

const EMAIL_MAX = 254; // RFC 5321 path limit
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 100;
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72; // bcrypt ignores everything past 72 bytes
const LOGIN_PASSWORD_MAX = 1024; // bounds work for login without locking out older accounts
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

// Express leaves req.body undefined when no JSON body is sent, and JSON can be
// an array or a primitive; treat anything that is not a plain object as empty.
function bodyOf(req) {
  const body = req.body;
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function checkEmail(raw, errors) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    errors.push({ field: 'email', message: 'Email is required' });
    return undefined;
  }
  const email = normalizeEmail(raw);
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) {
    errors.push({ field: 'email', message: 'Email must be a valid email address' });
    return undefined;
  }
  return email;
}

function validateRegister(req) {
  const { name, email, password } = bodyOf(req);
  const errors = [];
  const value = {};

  if (typeof name !== 'string' || name.trim() === '') {
    errors.push({ field: 'name', message: 'Name is required' });
  } else if (name.trim().length > NAME_MAX) {
    errors.push({ field: 'name', message: `Name must be at most ${NAME_MAX} characters` });
  } else if (CONTROL_CHARS.test(name)) {
    errors.push({ field: 'name', message: 'Name contains invalid characters' });
  } else {
    value.name = name.trim();
  }

  value.email = checkEmail(email, errors);

  // Passwords are never trimmed: whitespace is a legitimate part of a password.
  if (typeof password !== 'string' || password === '') {
    errors.push({ field: 'password', message: 'Password is required' });
  } else if (password.length < PASSWORD_MIN) {
    errors.push({ field: 'password', message: `Password must be at least ${PASSWORD_MIN} characters` });
  } else if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    errors.push({ field: 'password', message: `Password must be at most ${PASSWORD_MAX_BYTES} bytes` });
  } else {
    value.password = password;
  }

  return { value, errors };
}

// Login only checks shape, not the registration password policy, so accounts
// created before that policy existed can still sign in.
function validateLogin(req) {
  const { email, password } = bodyOf(req);
  const errors = [];
  const value = {};

  value.email = checkEmail(email, errors);

  if (typeof password !== 'string' || password === '') {
    errors.push({ field: 'password', message: 'Password is required' });
  } else if (password.length > LOGIN_PASSWORD_MAX) {
    errors.push({ field: 'password', message: 'Password is too long' });
  } else {
    value.password = password;
  }

  return { value, errors };
}

module.exports = {
  validateRegister,
  validateLogin,
  normalizeEmail,
  limits: { EMAIL_MAX, NAME_MAX, PASSWORD_MIN, PASSWORD_MAX_BYTES, LOGIN_PASSWORD_MAX },
};

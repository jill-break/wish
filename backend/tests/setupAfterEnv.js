// Every test file talks to the app from the same IP, so give each test a
// fresh rate-limit allowance instead of letting earlier tests use it up.
afterEach(() => {
  require('../routes/auth').resetRateLimits();
});

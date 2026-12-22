'use strict';
// Throwaway secrets for the automated tests and browser checks. They only exist in temporary
// test databases and are unrelated to the values in Backend/.env.
const crypto = require('node:crypto');

module.exports = {
  TEST_PASSWORDS: {
    admin: 'test-admin-pw',
    chairman: 'test-chair-pw',
    secretary: 'test-sec-pw',
    member: 'test-member-pw',
  },
  // A fresh random key for each run, used to encrypt the SMTP password in the test database.
  TEST_SECRET_KEY: crypto.randomBytes(32),
};

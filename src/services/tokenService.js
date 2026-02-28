const jwt = require('jsonwebtoken');

const ACCESS_SECRET = process.env.JWT_SECRET;
const REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
const ACCESS_EXPIRES = process.env.JWT_EXPIRES_IN || '1h';
const REFRESH_EXPIRES = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

/**
 * Issues a short-lived access token containing the user's
 * auth_id, email, and role — enough for any service to authorise requests.
 */
const issueAccessToken = (user) => {
  return jwt.sign(
    {
      auth_id: user.auth_id,
      email: user.email,
      role: user.role,
    },
    ACCESS_SECRET,
    { expiresIn: ACCESS_EXPIRES, issuer: 'auth-service' }
  );
};

/**
 * Issues a long-lived refresh token containing only the auth_id.
 * Stored (hashed) server-side so it can be revoked.
 */
const issueRefreshToken = (user) => {
  return jwt.sign(
    { auth_id: user.auth_id },
    REFRESH_SECRET,
    { expiresIn: REFRESH_EXPIRES, issuer: 'auth-service' }
  );
};

/**
 * Verifies and decodes an access token.
 * Returns the payload or throws a jwt error.
 */
const verifyAccessToken = (token) => {
  return jwt.verify(token, ACCESS_SECRET, { issuer: 'auth-service' });
};

/**
 * Verifies and decodes a refresh token.
 */
const verifyRefreshToken = (token) => {
  return jwt.verify(token, REFRESH_SECRET, { issuer: 'auth-service' });
};

module.exports = { issueAccessToken, issueRefreshToken, verifyAccessToken, verifyRefreshToken };

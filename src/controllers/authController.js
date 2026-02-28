const { validationResult } = require('express-validator');
const AuthUser = require('../models/AuthUser');
const { issueAccessToken, issueRefreshToken, verifyRefreshToken } = require('../services/tokenService');
const { publishUserRegistered } = require('../services/userServiceClient');
const logger = require('../config/logger');

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// ─── Register ─────────────────────────────────────────────────────────────────
const register = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password, firstName, lastName, role } = req.body;

    const existing = await AuthUser.findOne({ email });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const authUser = await AuthUser.create({ email, password, role });

    // Publish USER_REGISTERED event to SQS — User Service will consume and create the profile
    await publishUserRegistered({
      auth_id: authUser.auth_id,
      email,
      firstName,
      lastName,
      role: authUser.role,
    });

    const accessToken = issueAccessToken(authUser);
    const refreshToken = issueRefreshToken(authUser);

    // Persist refresh token
    await AuthUser.findByIdAndUpdate(authUser._id, {
      $push: { refreshTokens: refreshToken },
    });

    logger.info(`New user registered: ${email}`);

    res.status(201).json({
      message: 'Registration successful',
      accessToken,
      refreshToken,
      user: {
        auth_id: authUser.auth_id,
        email: authUser.email,
        role: authUser.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

// ─── Login ────────────────────────────────────────────────────────────────────
const login = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { email, password } = req.body;

    // Include password and lock fields (excluded by default in schema)
    const authUser = await AuthUser.findOne({ email }).select(
      '+password +failedLoginAttempts +lockedUntil +refreshTokens'
    );

    if (!authUser) {
      // Consistent error — don't reveal whether email exists
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!authUser.isActive) {
      return res.status(403).json({ error: 'Account has been deactivated' });
    }

    // Check account lock
    if (authUser.isLocked()) {
      const retryAfter = Math.ceil((authUser.lockedUntil - Date.now()) / 1000 / 60);
      return res.status(429).json({
        error: `Account locked. Try again in ${retryAfter} minute(s).`,
      });
    }

    const passwordMatch = await authUser.comparePassword(password);

    if (!passwordMatch) {
      // Increment failed attempts
      const attempts = authUser.failedLoginAttempts + 1;
      const update = { failedLoginAttempts: attempts };

      if (attempts >= MAX_FAILED_ATTEMPTS) {
        update.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
        update.failedLoginAttempts = 0;
        logger.warn(`Account locked after ${MAX_FAILED_ATTEMPTS} failed attempts: ${email}`);
      }

      await AuthUser.findByIdAndUpdate(authUser._id, update);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Successful login — reset counters
    const accessToken = issueAccessToken(authUser);
    const refreshToken = issueRefreshToken(authUser);

    await AuthUser.findByIdAndUpdate(authUser._id, {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
      $push: { refreshTokens: refreshToken },
    });

    logger.info(`User logged in: ${email}`);

    res.json({
      message: 'Login successful',
      accessToken,
      refreshToken,
      user: {
        auth_id: authUser.auth_id,
        email: authUser.email,
        role: authUser.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

// ─── Validate Token (called by Lambda Authorizer + Nginx auth_request) ───────
const validateToken = async (req, res, next) => {
  try {
    // Support two formats:
    // 1. JSON body { token } — called by Lambda Authorizer
    // 2. Authorization header — called by Nginx auth_request
    let token = req.body?.token;
    if (!token) {
      const authHeader = req.headers['authorization'] || req.headers['x-token'] || '';
      token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
    }

    if (!token) {
      return res.status(401).json({ error: 'Token is required' });
    }

    const { verifyAccessToken } = require('../services/tokenService');
    const payload = verifyAccessToken(token);

    // Confirm user is still active in DB
    const authUser = await AuthUser.findOne({ auth_id: payload.auth_id });
    if (!authUser || !authUser.isActive) {
      return res.status(401).json({ error: 'User account is inactive or deleted' });
    }

    // Set response headers so Nginx auth_request can forward them downstream
    // (mirrors what Lambda Authorizer context does in production)
    res.set('x-user-auth-id', payload.auth_id);
    res.set('x-user-email', payload.email);
    res.set('x-user-role', payload.role);

    res.json({
      valid: true,
      user: {
        auth_id: payload.auth_id,
        email: payload.email,
        role: payload.role,
      },
    });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token has expired' });
    }
    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid token' });
    }
    next(error);
  }
};

// ─── Refresh Token ────────────────────────────────────────────────────────────
const refresh = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token is required' });
    }

    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    // Check token is in our stored list (not revoked)
    const authUser = await AuthUser.findOne({ auth_id: payload.auth_id }).select('+refreshTokens');
    if (!authUser || !authUser.refreshTokens.includes(refreshToken)) {
      return res.status(401).json({ error: 'Refresh token has been revoked' });
    }

    if (!authUser.isActive) {
      return res.status(403).json({ error: 'Account has been deactivated' });
    }

    // Rotate refresh token
    const newAccessToken = issueAccessToken(authUser);
    const newRefreshToken = issueRefreshToken(authUser);

    await AuthUser.findByIdAndUpdate(authUser._id, {
      $pull: { refreshTokens: refreshToken },
      $push: { refreshTokens: newRefreshToken },
    });

    res.json({
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    });
  } catch (error) {
    next(error);
  }
};

// ─── Logout ───────────────────────────────────────────────────────────────────
const logout = async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      // Revoke just this refresh token
      await AuthUser.findOneAndUpdate(
        { auth_id: req.user.auth_id },
        { $pull: { refreshTokens: refreshToken } }
      );
    }

    logger.info(`User logged out: ${req.user.email}`);
    res.json({ message: 'Logged out successfully' });
  } catch (error) {
    next(error);
  }
};

module.exports = { register, login, validateToken, refresh, logout };

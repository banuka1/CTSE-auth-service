const { verifyAccessToken } = require('../services/tokenService');
const logger = require('../config/logger');

/**
 * Verifies the JWT locally (Auth Service is the issuer so it can verify directly).
 * Other services call POST /api/auth/validate instead.
 */
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  try {
    req.user = verifyAccessToken(token);
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token has expired' });
    }
    return res.status(401).json({ error: 'Invalid token' });
  }
};

/**
 * Protects service-to-service endpoints (e.g. /validate).
 * Validates the shared internal secret header.
 */
const authenticateInternalService = (req, res, next) => {
  const secret = req.headers['x-internal-secret'];
  if (!secret || secret !== process.env.INTERNAL_SERVICE_SECRET) {
    logger.warn(`Rejected internal call — bad secret from ${req.ip}`);
    return res.status(401).json({ error: 'Invalid internal service secret' });
  }
  next();
};

module.exports = { authenticateToken, authenticateInternalService };

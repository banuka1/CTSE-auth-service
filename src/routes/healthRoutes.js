const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();

/**
 * @swagger
 * /health:
 *   get:
 *     summary: Health check
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is healthy
 *       503:
 *         description: Service is unhealthy
 */
router.get('/', (req, res) => {
  const dbStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  const healthy = dbStatus === 'connected';

  res.status(healthy ? 200 : 503).json({
    service: 'auth-service',
    status: healthy ? 'healthy' : 'unhealthy',
    timestamp: new Date().toISOString(),
    dependencies: {
      mongodb: dbStatus,
    },
  });
});

module.exports = router;

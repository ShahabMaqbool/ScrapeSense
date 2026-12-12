const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/roleCheck');
const {
  getSubscription,
  getAllPlans,
  upgradeToPremium,
  resetMonthlyQuota,
} = require('../controllers/subscription.controller');

router.use(verifyToken);

// GET /api/subscription/status
router.get('/status', getSubscription);

// GET /api/subscription/plans
router.get('/plans', getAllPlans);

// POST /api/subscription/upgrade
router.post('/upgrade', upgradeToPremium);

// POST /api/subscription/reset-quota (admin only — called by cron)
router.post('/reset-quota', requireRole('admin'), resetMonthlyQuota);

module.exports = router;
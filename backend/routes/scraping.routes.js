'use strict';
const express = require('express');
const router  = express.Router();
const { body } = require('express-validator');
const { verifyToken }          = require('../middleware/auth');
const { checkScrapingQuota }   = require('../middleware/roleCheck');
const { authLimiter }          = require('../middleware/rateLimiter');
const {
  createJob, listJobs, getJob, getJobResults, cancelJob, getStats,
} = require('../controllers/scraping.controller');

// All scraping routes require auth
router.use(verifyToken);

// Stats
router.get('/stats', getStats);

// Job management
router.post('/jobs',
  authLimiter,
  checkScrapingQuota,
  [
    body('keyword').trim().notEmpty().withMessage('Keyword is required.').isLength({ max: 100 }),
    body('location').trim().notEmpty().withMessage('Location is required.').isLength({ max: 100 }),
  ],
  createJob
);

router.get('/jobs',              listJobs);
router.get('/jobs/:id',         getJob);
router.get('/jobs/:id/results', getJobResults);
router.delete('/jobs/:id',      cancelJob);

module.exports = router;

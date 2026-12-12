'use strict';
const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const {
  listLeads,
  createLead,
  updateLeadStage,
  updateLeadMeta,
  deduplicateLeads,
  exportLeads,
} = require('../controllers/leads.controller');

router.use(verifyToken);

router.get('/export', exportLeads);
router.post('/deduplicate', deduplicateLeads);
router.get('/', listLeads);
router.post('/', createLead);
router.patch('/:id/stage', updateLeadStage);
router.patch('/:id/meta', updateLeadMeta);

module.exports = router;

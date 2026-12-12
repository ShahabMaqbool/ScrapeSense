const express = require('express');
const router = express.Router();
const { verifyToken } = require('../middleware/auth');
const {
  updateProfile,
  getGmailAuthUrl,
  gmailCallback,
  unbindGmail,
} = require('../controllers/profile.controller');

// Google redirects here without the application's Bearer token.
router.get('/gmail/callback', gmailCallback);

// All application profile routes require authentication
router.use(verifyToken);

// PUT /api/profile/update
router.put('/update', updateProfile);

// GET /api/profile/gmail/auth-url — get Gmail OAuth URL
router.get('/gmail/auth-url', getGmailAuthUrl);

// DELETE /api/profile/gmail/unbind
router.delete('/gmail/unbind', unbindGmail);

module.exports = router;

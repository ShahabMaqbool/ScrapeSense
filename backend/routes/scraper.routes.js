
const express = require('express');
const router = express.Router();
const scraperController = require('../controllers/scraper.controller');
const authMiddleware = require('../middleware/auth'); // Assuming your auth middleware file is named auth.js

// Use authMiddleware.verifyToken instead of authMiddleware directly
router.post('/start', authMiddleware.verifyToken, scraperController.startScraping);

module.exports = router;
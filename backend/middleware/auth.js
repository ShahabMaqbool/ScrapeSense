const jwt = require('jsonwebtoken');
const pool = require('../config/db');
require('dotenv').config();

const verifyToken = async (req, res, next) => {
  try {
    // Prefer HttpOnly cookie if present, fallback to Authorization Bearer header
    let token = req.cookies?.token;
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.split(' ')[1];
      }
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'Access token missing' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const result = await pool.query(
      `SELECT id, full_name, email, role, account_status, subscription_tier,
              scraping_quota, scraping_used, token_version
       FROM users WHERE id = $1`,
      [decoded.id]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    const user = result.rows[0];

    if (user.account_status === 'suspended') {
      return res.status(403).json({ success: false, message: 'Account suspended. Contact admin.' });
    }

    // Reject tokens issued before logout or password reset
    const currentTokenVersion = Number(user.token_version ?? 0);
    if (Number(decoded.tokenVersion ?? 0) !== currentTokenVersion) {
      return res.status(401).json({
        success: false,
        message: 'Session has expired or been revoked. Please login again.',
      });
    }

    req.user = user;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired. Please login again.' });
    }
    return res.status(401).json({ success: false, message: 'Invalid token' });
  }
};

module.exports = { verifyToken };
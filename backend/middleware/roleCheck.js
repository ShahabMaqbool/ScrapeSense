// Role-Based Access Control (RBAC) Middleware
// Usage: router.get('/admin-route', verifyToken, requireRole('admin'), controller)

const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Access denied. Required role: ${allowedRoles.join(' or ')}`,
      });
    }

    next();
  };
};

// Middleware to check if user has remaining scraping quota
const checkScrapingQuota = async (req, res, next) => {
  const user = req.user;
  if (user.scraping_used >= user.scraping_quota) {
    return res.status(429).json({
      success: false,
      message: 'Monthly scraping quota exhausted. Upgrade to Premium for more.',
      quota: { used: user.scraping_used, limit: user.scraping_quota },
    });
  }
  next();
};

module.exports = { requireRole, checkScrapingQuota };

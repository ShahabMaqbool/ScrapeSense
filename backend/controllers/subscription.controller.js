const pool = require('../config/db');

const subscriptionQuery = `
    SELECT subscription_tier, scraping_quota, scraping_used, quota_reset_date,
           ROUND((scraping_used::numeric / NULLIF(scraping_quota, 0)) * 100, 2) AS usage_percent
    FROM users
    WHERE id = $1
`;

// Get subscription status
exports.getSubscription = async (req, res) => {
    try {
        const { rows } = await pool.query(subscriptionQuery, [req.user.id]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        res.status(200).json({ success: true, subscription: rows[0] });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Get all subscription plans
exports.getAllPlans = async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT tier, scraping_quota, price_monthly, description
             FROM subscription_plans ORDER BY price_monthly ASC`
        );
        res.status(200).json({ success: true, plans: rows });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Upgrade to premium
exports.upgradeToPremium = async (req, res) => {
    try {
        const { rowCount } = await pool.query(
            `UPDATE users
             SET subscription_tier = 'premium', scraping_quota = 500,
                 updated_at = NOW()
             WHERE id = $1`,
            [req.user.id]
        );
        if (rowCount === 0) {
            return res.status(404).json({ success: false, message: 'User not found.' });
        }
        const { rows } = await pool.query(subscriptionQuery, [req.user.id]);
        res.status(200).json({
            success: true,
            message: 'Successfully upgraded to premium.',
            subscription: rows[0],
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// Reset monthly quota (due users by default, or specific userId / force: true)
exports.resetMonthlyQuota = async (req, res) => {
    try {
        const { force = false, userId = null } = req.body || {};

        let query = `
            UPDATE users
            SET scraping_used = 0,
                quota_reset_date = NOW() + INTERVAL '30 days',
                updated_at = NOW()
            WHERE quota_reset_date <= NOW()
        `;
        const params = [];

        if (userId) {
            query = `
                UPDATE users
                SET scraping_used = 0,
                    quota_reset_date = NOW() + INTERVAL '30 days',
                    updated_at = NOW()
                WHERE id = $1
            `;
            params.push(userId);
        } else if (force === true) {
            query = `
                UPDATE users
                SET scraping_used = 0,
                    quota_reset_date = NOW() + INTERVAL '30 days',
                    updated_at = NOW()
            `;
        }

        const { rowCount } = await pool.query(query, params);
        res.status(200).json({
            success: true,
            message: 'Monthly quota reset successfully.',
            users_reset: rowCount,
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
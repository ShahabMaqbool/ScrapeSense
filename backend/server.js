'use strict';
const http         = require('http');
const express      = require('express');
const helmet       = require('helmet');
const cors         = require('cors');
const cookieParser = require('cookie-parser');
const passport     = require('./config/passport');
const pool         = require('./config/db');
const { initSocket } = require('./socket');
const { apiLimiter } = require('./middleware/rateLimiter');
require('dotenv').config();

const app    = express();
const server = http.createServer(app);

// ─── Security headers ─────────────────────────────────────
app.use(helmet());

// ─── CORS ─────────────────────────────────────────────────
app.use(cors({
  origin:      process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true,
  methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── Parsers ─────────────────────────────────────────────
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

// ─── Passport ────────────────────────────────────────────
app.use(passport.initialize());

// ─── Rate limiting ────────────────────────────────────────
app.use('/api', apiLimiter);

// ─── Routes ──────────────────────────────────────────────
app.use('/api/auth',         require('./routes/auth.routes'));
app.use('/api/profile',      require('./routes/profile.routes'));
app.use('/api/subscription', require('./routes/subscription.routes'));
app.use('/api/scraping',     require('./routes/scraping.routes'));  // ← Module 2
app.use('/api/scraper',      require('./routes/scraper.routes'));   // Legacy Module 2 compatibility
app.use('/api/leads',        require('./routes/leads.routes'));

// ─── Health ───────────────────────────────────────────────
app.get('/api/health', (_, res) =>
  res.json({ success: true, message: 'ScrapeSense API running', env: process.env.NODE_ENV })
);

// ─── 404 ─────────────────────────────────────────────────
app.use((req, res) =>
  res.status(404).json({ success: false, message: `Route ${req.originalUrl} not found.` })
);

// ─── Global error handler ─────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[Unhandled]', err.message);
  res.status(500).json({ success: false, message: 'Internal server error.' });
});

// ─── Socket.io — MUST attach to http server, not express app ──
const io = initSocket(server);
console.log('✅  Socket.io initialized');

// ─── Automatic Monthly Quota Reset Scheduler ──────────────
// Periodically resets scraping_used for users whose quota_reset_date has passed
const QUOTA_CHECK_INTERVAL_MS = Number(process.env.QUOTA_CHECK_INTERVAL_MS) || 60 * 60 * 1000; // Default: every 1 hour
let isResettingQuota = false;

const runDueQuotaReset = async () => {
  if (isResettingQuota) return;
  isResettingQuota = true;
  try {
    const { rowCount } = await pool.query(
      `UPDATE users
       SET scraping_used = 0,
           quota_reset_date = NOW() + INTERVAL '30 days',
           updated_at = NOW()
       WHERE quota_reset_date <= NOW()`
    );
    if (rowCount > 0) {
      console.log(`🔄 Auto quota reset completed for ${rowCount} user(s).`);
    }
  } catch (err) {
    console.error('[QuotaScheduler]', err.message);
  } finally {
    isResettingQuota = false;
  }
};

// ─── Start ────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀  ScrapeSense API  →  http://localhost:${PORT}  [${process.env.NODE_ENV}]`);

  // Run once on startup for any already-expired quotas, then repeat on interval
  runDueQuotaReset();
  const quotaTimer = setInterval(runDueQuotaReset, QUOTA_CHECK_INTERVAL_MS);
  if (typeof quotaTimer.unref === 'function') {
    quotaTimer.unref();
  }
});
const { google } = require('googleapis');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
require('dotenv').config();

// ─── Gmail OAuth2 Client ─────────────────────────────────
const oauth2Client = new google.auth.OAuth2(
  process.env.GMAIL_CLIENT_ID,
  process.env.GMAIL_CLIENT_SECRET,
  process.env.GMAIL_REDIRECT_URI
);

// ─── UPDATE PROFILE ──────────────────────────────────────
const updateProfile = async (req, res) => {
  try {
    const { full_name, business_name, industry, target_city } = req.body;
    const userId = req.user.id;

    const result = await pool.query(
      `UPDATE users
       SET full_name = COALESCE($1, full_name),
           business_name = COALESCE($2, business_name),
           industry = COALESCE($3, industry),
           target_city = COALESCE($4, target_city)
       WHERE id = $5
       RETURNING id, full_name, email, business_name, industry, target_city, role`,
      [full_name, business_name, industry, target_city, userId]
    );

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: result.rows[0],
    });
  } catch (err) {
    console.error('Profile update error:', err.message);
    return res.status(500).json({ success: false, message: 'Server error updating profile' });
  }
};

// ─── GET GMAIL OAUTH URL ─────────────────────────────────
// Generates the Google authorization URL for Gmail binding
const getGmailAuthUrl = (req, res) => {
  const scopes = [
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/userinfo.email',
  ];

  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: scopes,
    state: jwt.sign({ userId: req.user.id }, process.env.JWT_SECRET, { expiresIn: '10m' }),
    prompt: 'consent',             // force consent to get refresh_token every time
  });

  return res.status(200).json({ success: true, auth_url: url });
};

// ─── GMAIL OAUTH CALLBACK ────────────────────────────────
// Called after user grants Gmail permission
const gmailCallback = async (req, res) => {
  try {
    const { code, state } = req.query;

    if (!code || !state) {
      return res.redirect(`${process.env.FRONTEND_URL}/profile?gmail=error`);
    }

    const { userId } = jwt.verify(state, process.env.JWT_SECRET);

    // Exchange code for tokens
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    // Get Gmail address of bound account
    const oauth2 = google.oauth2({ version: 'v2', auth: oauth2Client });
    const { data } = await oauth2.userinfo.get();

    // Save tokens and bound email to DB
    await pool.query(
      `UPDATE users
       SET gmail_access_token  = $1,
           gmail_refresh_token = $2,
           gmail_bound_email   = $3,
           gmail_bound_at      = NOW()
       WHERE id = $4`,
      [tokens.access_token, tokens.refresh_token, data.email, userId]
    );

    return res.redirect(`${process.env.FRONTEND_URL}/profile?gmail=success`);
  } catch (err) {
    console.error('Gmail callback error:', err.message);
    return res.redirect(`${process.env.FRONTEND_URL}/profile?gmail=error`);
  }
};

// ─── UNBIND GMAIL ────────────────────────────────────────
const unbindGmail = async (req, res) => {
  try {
    await pool.query(
      `UPDATE users
       SET gmail_access_token  = NULL,
           gmail_refresh_token = NULL,
           gmail_bound_email   = NULL,
           gmail_bound_at      = NULL
       WHERE id = $1`,
      [req.user.id]
    );

    return res.status(200).json({ success: true, message: 'Gmail account unlinked successfully' });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error unbinding Gmail' });
  }
};

module.exports = { updateProfile, getGmailAuthUrl, gmailCallback, unbindGmail };

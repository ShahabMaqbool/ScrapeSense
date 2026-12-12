const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { validationResult } = require('express-validator');
const pool = require('../config/db');
require('dotenv').config();

// Nodemailer transporter setup for Gmail
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// Helper: Generate JWT token bound to current token_version
const generateToken = (user) => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      tokenVersion: Number(user.token_version ?? 0),
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

// Helper: Cookie options for HttpOnly auth token
const getAuthCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    sameSite: isProduction ? 'none' : 'lax',
    secure: isProduction,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
};

// Register user
const register = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { full_name, email, password, role, admin_setup_key, adminSetupKey } = req.body;

    const existingUser = await pool.query(
      'SELECT id FROM users WHERE email = $1',
      [email]
    );
    if (existingUser.rows.length > 0) {
      return res.status(409).json({ success: false, message: 'Email already registered' });
    }

    const salt = await bcrypt.genSalt(12);
    const password_hash = await bcrypt.hash(password, salt);

    const requestedAdmin = role === 'admin' || role === 'agency_owner';
    const providedSetupKey = admin_setup_key || adminSetupKey;
    const hasValidAdminKey =
      requestedAdmin &&
      Boolean(process.env.ADMIN_SETUP_KEY) &&
      providedSetupKey === process.env.ADMIN_SETUP_KEY;

    const assignedRole = hasValidAdminKey ? 'admin' : 'sales_agent';

    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, token_version)
       VALUES ($1, $2, $3, $4, 0)
       RETURNING id, full_name, email, role, subscription_tier, scraping_quota, scraping_used, token_version, created_at`,
      [full_name, email, password_hash, assignedRole]
    );

    const newUser = result.rows[0];
    const token = generateToken(newUser);
    res.cookie('token', token, getAuthCookieOptions());

    const { token_version, ...userSafe } = newUser;

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      user: userSafe,
    });
  } catch (err) {
    console.error('Register error:', err.message);
    return res.status(500).json({ success: false, message: 'Server error during registration' });
  }
};

// Login user
const login = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { email, password } = req.body;

    const result = await pool.query(
      `SELECT id, full_name, email, password_hash, role, account_status,
              subscription_tier, scraping_quota, scraping_used, token_version,
              business_name, industry, target_city, gmail_bound_email
       FROM users WHERE email = $1`,
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const user = result.rows[0];

    if (user.account_status === 'suspended') {
      return res.status(403).json({ success: false, message: 'Account suspended. Contact admin.' });
    }

    if (!user.password_hash) {
      return res.status(401).json({ success: false, message: 'Please login with Google for this account' });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    const token = generateToken(user);
    res.cookie('token', token, getAuthCookieOptions());
    const { password_hash, token_version, ...userSafe } = user;

    return res.status(200).json({
      success: true,
      message: 'Login successful',
      user: userSafe,
    });
  } catch (err) {
    console.error('Login error:', err.message);
    return res.status(500).json({ success: false, message: 'Server error during login' });
  }
};

// Google OAuth callback (sets HttpOnly cookie without exposing token in URL query)
const googleCallback = async (req, res) => {
  try {
    const user = req.user;
    const dbRes = await pool.query(
      'SELECT id, email, role, token_version FROM users WHERE id = $1',
      [user.id]
    );
    const tokenUser = dbRes.rows[0] || user;
    const token = generateToken(tokenUser);
    res.cookie('token', token, getAuthCookieOptions());
    res.redirect(`${process.env.FRONTEND_URL}/auth/google/success`);
  } catch (err) {
    console.error('Google OAuth callback error:', err.message);
    res.redirect(`${process.env.FRONTEND_URL}/login?error=oauth_failed`);
  }
};

// Get current user profile
const getMe = async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, full_name, email, role, account_status, subscription_tier,
              scraping_quota, scraping_used, quota_reset_date,
              business_name, industry, target_city, gmail_bound_email, created_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );
    return res.status(200).json({ success: true, user: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Forgot password controller with English email template
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    const result = await pool.query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Email not found' });
    }

    const user = result.rows[0];

    if (!user.password_hash) {
      return res.status(400).json({
        success: false,
        message: 'This account uses Google Sign-in. Please log in with Google.',
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const otpExpires = new Date(Date.now() + 10 * 60000);

    await pool.query(
      'UPDATE users SET reset_otp = $1, reset_otp_expires = $2 WHERE email = $3',
      [otp, otpExpires, email]
    );

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: email,
      subject: 'Password Reset OTP - ScrapeSense',
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; background-color: #f3f4f6; border-radius: 8px;">
          <h2 style="color: #1e3a8a;">Password Reset OTP</h2>
          <p>You have requested to reset your password. Your OTP code is:</p>
          <h1 style="color: #2563eb; letter-spacing: 4px; font-size: 32px;">${otp}</h1>
          <p style="margin-top: 20px; color: #6b7280; font-size: 12px;">This code will expire in 10 minutes. If you didn't request this, please ignore this email.</p>
        </div>
      `,
    };

    await transporter.sendMail(mailOptions);

    res.status(200).json({
      success: true,
      message: 'Password reset OTP sent to your email successfully!',
    });
  } catch (err) {
    console.error('Forgot password error:', err.message);
    res.status(500).json({ success: false, message: 'Server error during email sending' });
  }
};

// Reset password controller using OTP, Email, and New Password + revoke existing JWTs
const resetPassword = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    const result = await pool.query(
      'SELECT id FROM users WHERE email = $1 AND reset_otp = $2 AND reset_otp_expires > NOW()',
      [email, otp]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP code' });
    }

    const userId = result.rows[0].id;

    const salt = await bcrypt.genSalt(12);
    const password_hash = await bcrypt.hash(newPassword, salt);

    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           reset_otp = NULL,
           reset_otp_expires = NULL,
           token_version = token_version + 1
       WHERE id = $2`,
      [password_hash, userId]
    );

    const { httpOnly, sameSite, secure, path } = getAuthCookieOptions();
    res.clearCookie('token', { httpOnly, sameSite, secure, path });

    res.status(200).json({ success: true, message: 'Password updated successfully!' });
  } catch (err) {
    console.error('Reset password error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

const verifyOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;

    const result = await pool.query(
      'SELECT id FROM users WHERE email = $1 AND reset_otp = $2 AND reset_otp_expires > NOW()',
      [email, otp]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ success: false, message: 'Incorrect OTP or expired code' });
    }

    res.status(200).json({ success: true, message: 'OTP verified successfully!' });
  } catch (err) {
    console.error('Verify OTP error:', err.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// Logout: clear cookie and revoke existing tokens via token_version increment
const logout = async (req, res) => {
  try {
    let rawToken = req.cookies?.token;
    if (!rawToken && req.headers.authorization?.startsWith('Bearer ')) {
      rawToken = req.headers.authorization.split(' ')[1];
    }

    if (rawToken) {
      try {
        const decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
        if (decoded?.id) {
          await pool.query(
            'UPDATE users SET token_version = token_version + 1 WHERE id = $1',
            [decoded.id]
          );
        }
      } catch {
        // Ignore invalid/expired token on logout; cookie will still be cleared
      }
    }

    const { httpOnly, sameSite, secure, path } = getAuthCookieOptions();
    res.clearCookie('token', { httpOnly, sameSite, secure, path });
    return res.status(200).json({ success: true, message: 'Logged out successfully.' });
  } catch (err) {
    console.error('Logout error:', err.message);
    return res.status(500).json({ success: false, message: 'Server error during logout' });
  }
};

module.exports = { register, login, googleCallback, getMe, forgotPassword, resetPassword, verifyOtp, logout };
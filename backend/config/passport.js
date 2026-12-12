const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const pool = require('./db');
require('dotenv').config();

passport.use(
  new GoogleStrategy(
    {
      clientID:     process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL:  process.env.GOOGLE_CALLBACK_URL,
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const email = profile.emails[0].value;
        const fullName = profile.displayName;
        const googleId = profile.id;

        // Check if user already exists by google_id or email
        const existingUser = await pool.query(
          'SELECT * FROM users WHERE google_id = $1 OR email = $2',
          [googleId, email]
        );

        if (existingUser.rows.length > 0) {
          // User exists — update google_id if missing
          const user = existingUser.rows[0];
          if (!user.google_id) {
            await pool.query(
              'UPDATE users SET google_id = $1 WHERE id = $2',
              [googleId, user.id]
            );
          }
          return done(null, existingUser.rows[0]);
        }

        // New user — register via Google OAuth
        const newUser = await pool.query(
          `INSERT INTO users (full_name, email, google_id, role, account_status)
           VALUES ($1, $2, $3, 'sales_agent', 'active')
           RETURNING *`,
          [fullName, email, googleId]
        );

        return done(null, newUser.rows[0]);
      } catch (err) {
        return done(err, null);
      }
    }
  )
);

module.exports = passport;

-- Migration 005: Password reset OTP fields
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS reset_otp VARCHAR(6),
  ADD COLUMN IF NOT EXISTS reset_otp_expires TIMESTAMP;

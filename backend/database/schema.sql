-- ============================================================
-- ScrapeSense Database Schema — Module 1
-- Run this file in PostgreSQL to initialize the database
-- Command: psql -U postgres -d scrapsense_db -f schema.sql
-- ============================================================

-- Create database (run separately if needed)
-- CREATE DATABASE scrapsense_db;

-- ─── ENUM TYPES ─────────────────────────────────────────
CREATE TYPE user_role AS ENUM ('admin', 'sales_agent');
CREATE TYPE subscription_tier AS ENUM ('free', 'premium');
CREATE TYPE account_status AS ENUM ('active', 'suspended');

-- ─── USERS TABLE ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                  SERIAL PRIMARY KEY,
  full_name           VARCHAR(100) NOT NULL,
  email               VARCHAR(150) UNIQUE NOT NULL,
  password_hash       VARCHAR(255),                     -- NULL for OAuth users
  role                user_role DEFAULT 'sales_agent',
  account_status      account_status DEFAULT 'active',

  -- Business Profile
  business_name       VARCHAR(150),
  industry            VARCHAR(100),
  target_city         VARCHAR(100),

  -- Google OAuth (for Login)
  google_id           VARCHAR(100) UNIQUE,

  -- Gmail OAuth Binding (for Outreach — separate from login)
  gmail_access_token  TEXT,
  gmail_refresh_token TEXT,
  gmail_bound_email   VARCHAR(150),
  gmail_bound_at      TIMESTAMP,

  -- Subscription
  subscription_tier   subscription_tier DEFAULT 'free',
  scraping_quota      INTEGER DEFAULT 50,              -- monthly scrape limit
  scraping_used       INTEGER DEFAULT 0,               -- used this month
  quota_reset_date    TIMESTAMP DEFAULT (NOW() + INTERVAL '30 days'),

  -- Timestamps
  created_at          TIMESTAMP DEFAULT NOW(),
  updated_at          TIMESTAMP DEFAULT NOW()
);

-- ─── REFRESH TOKENS TABLE ───────────────────────────────
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
  token       TEXT NOT NULL,
  expires_at  TIMESTAMP NOT NULL,
  created_at  TIMESTAMP DEFAULT NOW()
);

-- ─── SUBSCRIPTION PLANS TABLE ───────────────────────────
CREATE TABLE IF NOT EXISTS subscription_plans (
  id              SERIAL PRIMARY KEY,
  tier            subscription_tier UNIQUE NOT NULL,
  scraping_quota  INTEGER NOT NULL,
  price_monthly   DECIMAL(10, 2) NOT NULL,
  description     TEXT
);

-- ─── SEED SUBSCRIPTION PLANS ────────────────────────────
INSERT INTO subscription_plans (tier, scraping_quota, price_monthly, description)
VALUES
  ('free',    50,   0.00, 'Free plan: 50 scraping jobs/month, basic features'),
  ('premium', 500, 29.99, 'Premium plan: 500 scraping jobs/month, all features')
ON CONFLICT (tier) DO NOTHING;

-- ─── INDEXES ────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_users_email      ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_google_id  ON users(google_id);
CREATE INDEX IF NOT EXISTS idx_refresh_user_id  ON refresh_tokens(user_id);

-- ─── AUTO UPDATE updated_at TRIGGER ─────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_users_updated_at
BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION update_updated_at();



-- Leads Table for Module 2
CREATE TABLE IF NOT EXISTS leads (
    id SERIAL PRIMARY KEY,
    user_id INT REFERENCES users(id) ON DELETE CASCADE,
    business_name VARCHAR(255) NOT NULL,
    website VARCHAR(255),
    phone VARCHAR(50),
    address TEXT,
    contact_person VARCHAR(150),
    role_classification VARCHAR(100), -- e.g., "Owner", "HR"
    business_summary TEXT,           -- 2-line AI summary
    status VARCHAR(50) DEFAULT 'New', -- Kanban pipeline status
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE users
ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
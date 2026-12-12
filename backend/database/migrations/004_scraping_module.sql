-- ============================================================
-- Migration 004: AI Scraping Engine Tables
-- Run: npm run migrate
-- ============================================================

-- Job status enum
CREATE TYPE job_status AS ENUM (
  'pending', 'running', 'completed', 'failed', 'cancelled'
);

-- Crawl status per lead
CREATE TYPE crawl_status AS ENUM (
  'pending', 'crawled', 'skipped', 'failed'
);

-- ─── SCRAPING JOBS ────────────────────────────────────────
-- One row per scraping job initiated by a user
CREATE TABLE IF NOT EXISTS scraping_jobs (
  id                SERIAL PRIMARY KEY,
  user_id           INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Search parameters
  keyword           VARCHAR(200) NOT NULL,
  location          VARCHAR(200) NOT NULL,
  search_query      VARCHAR(400) NOT NULL,    -- "keyword location" combined

  -- Progress tracking
  status            job_status   NOT NULL DEFAULT 'pending',
  total_found       INTEGER      NOT NULL DEFAULT 0,   -- businesses found on Maps
  total_crawled     INTEGER      NOT NULL DEFAULT 0,   -- websites visited
  leads_extracted   INTEGER      NOT NULL DEFAULT 0,   -- contacts found

  -- Error handling
  error_message     TEXT,
  last_error_at     TIMESTAMP,

  -- Timing
  started_at        TIMESTAMP,
  completed_at      TIMESTAMP,
  created_at        TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- ─── SCRAPED LEADS ────────────────────────────────────────
-- One row per business discovered in a scraping job
CREATE TABLE IF NOT EXISTS scraped_leads (
  id                    SERIAL PRIMARY KEY,
  job_id                INTEGER      NOT NULL REFERENCES scraping_jobs(id) ON DELETE CASCADE,
  user_id               INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Business info from Google Maps
  business_name         VARCHAR(300) NOT NULL,
  address               TEXT,
  city                  VARCHAR(100),
  country               VARCHAR(100) DEFAULT 'Pakistan',
  website               VARCHAR(500),
  google_place_id       VARCHAR(200),
  google_rating         DECIMAL(3,2),
  google_total_reviews  INTEGER,
  industry              VARCHAR(150),

  -- Raw phones from Google Maps
  google_phone          VARCHAR(50),

  -- Crawl metadata
  crawl_status          crawl_status NOT NULL DEFAULT 'pending',
  crawl_error           TEXT,
  source_url            VARCHAR(500),

  -- ALL contacts found before ML (stored as JSON for audit)
  raw_contacts          JSONB        NOT NULL DEFAULT '[]',

  -- ML-classified contacts (best per role)
  owner_name            VARCHAR(200),
  owner_email           VARCHAR(200),
  owner_phone           VARCHAR(50),
  owner_email_score     DECIMAL(5,4),   -- ML confidence 0.0000–1.0000
  owner_phone_score     DECIMAL(5,4),

  hr_name               VARCHAR(200),
  hr_email              VARCHAR(200),
  hr_phone              VARCHAR(50),
  hr_email_score        DECIMAL(5,4),
  hr_phone_score        DECIMAL(5,4),

  -- NLP service summary
  service_summary       TEXT,
  summary_source        VARCHAR(30) DEFAULT 'none', -- openai | gemini | rule_based | none

  -- Pipeline status (used in Module 3)
  pipeline_status       VARCHAR(30) DEFAULT 'new',  -- new | contacted | interested | converted

  -- Timestamps
  created_at            TIMESTAMP    NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMP    NOT NULL DEFAULT NOW()
);

-- ─── INDEXES ──────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_jobs_user_id    ON scraping_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status     ON scraping_jobs(status);
CREATE INDEX IF NOT EXISTS idx_leads_job_id    ON scraped_leads(job_id);
CREATE INDEX IF NOT EXISTS idx_leads_user_id   ON scraped_leads(user_id);
CREATE INDEX IF NOT EXISTS idx_leads_business  ON scraped_leads(business_name);
CREATE INDEX IF NOT EXISTS idx_leads_pipeline  ON scraped_leads(pipeline_status);

-- ─── TRIGGERS ─────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_jobs_updated_at  ON scraping_jobs;
DROP TRIGGER IF EXISTS trg_leads_updated_at ON scraped_leads;

CREATE TRIGGER trg_jobs_updated_at
  BEFORE UPDATE ON scraping_jobs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_leads_updated_at
  BEFORE UPDATE ON scraped_leads
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

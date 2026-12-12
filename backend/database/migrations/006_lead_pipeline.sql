ALTER TABLE scraped_leads
  ADD COLUMN IF NOT EXISTS pipeline_stage VARCHAR(32) DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS tags TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE scraped_leads
SET pipeline_stage = CASE
  WHEN LOWER(COALESCE(pipeline_status, 'new')) IN ('new', 'contacted', 'interested', 'converted', 'rejected')
    THEN LOWER(COALESCE(pipeline_status, 'new'))
  ELSE 'new'
END
WHERE pipeline_stage IS NULL OR pipeline_stage = 'new';

CREATE INDEX IF NOT EXISTS idx_scraped_leads_pipeline_stage
  ON scraped_leads(pipeline_stage);
CREATE INDEX IF NOT EXISTS idx_scraped_leads_user_duplicate
  ON scraped_leads(user_id, is_duplicate, is_archived);

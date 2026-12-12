'use strict';
const pool = require('../config/db');

const STAGES = new Set(['new', 'contacted', 'interested', 'converted', 'rejected']);
let leadPipelineSchemaPromise;

async function ensureLeadPipelineColumns() {
  if (!leadPipelineSchemaPromise) {
    leadPipelineSchemaPromise = pool.query(`
      ALTER TABLE scraped_leads
        ADD COLUMN IF NOT EXISTS pipeline_stage VARCHAR(32) DEFAULT 'new',
        ADD COLUMN IF NOT EXISTS tags TEXT[] DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '',
        ADD COLUMN IF NOT EXISTS is_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE
    `).catch(error => {
      leadPipelineSchemaPromise = null;
      throw error;
    });
  }
  await leadPipelineSchemaPromise;
}

const LEAD_FIELDS = `
  l.id,
  l.job_id,
  l.business_name,
  l.address,
  l.city,
  l.country,
  l.website,
  l.google_phone,
  l.owner_name,
  l.owner_email,
  l.owner_phone,
  l.owner_email_score,
  l.owner_phone_score,
  l.hr_name,
  l.hr_email,
  l.hr_phone,
  l.hr_email_score,
  l.hr_phone_score,
  l.industry,
  l.service_summary AS ai_summary,
  l.pipeline_stage,
  l.pipeline_stage AS pipeline_status,
  l.tags,
  l.notes,
  l.is_duplicate,
  l.created_at,
  CASE
    WHEN l.owner_email IS NOT NULL OR l.owner_phone IS NOT NULL THEN 'Owner'
    WHEN l.hr_email IS NOT NULL OR l.hr_phone IS NOT NULL THEN 'HR'
    ELSE NULL
  END AS predicted_role,
  CASE
    WHEN l.owner_email_score IS NULL AND l.owner_phone_score IS NULL
      AND l.hr_email_score IS NULL AND l.hr_phone_score IS NULL THEN NULL
    ELSE GREATEST(
      COALESCE(l.owner_email_score, 0),
      COALESCE(l.owner_phone_score, 0),
      COALESCE(l.hr_email_score, 0),
      COALESCE(l.hr_phone_score, 0)
    )
  END AS confidence
`;

function buildLeadFilters(query, userId) {
  const clauses = ['l.user_id = $1', 'j.user_id = $1', 'l.is_archived = FALSE'];
  const values = [userId];

  if (query.stage) {
    const stage = String(query.stage).toLowerCase();
    if (!STAGES.has(stage)) {
      return { error: 'Invalid pipeline stage.' };
    }
    values.push(stage);
    clauses.push(`l.pipeline_stage = $${values.length}`);
  }
  if (query.search) {
    const search = String(query.search).trim();
    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(
        l.business_name ILIKE $${values.length}
        OR COALESCE(l.city, '') ILIKE $${values.length}
        OR COALESCE(l.address, '') ILIKE $${values.length}
        OR COALESCE(l.owner_email, '') ILIKE $${values.length}
        OR COALESCE(l.hr_email, '') ILIKE $${values.length}
      )`);
    }
  }
  if (query.jobId !== undefined) {
    if (!/^\d+$/.test(String(query.jobId))) {
      return { error: 'Invalid jobId.' };
    }
    values.push(Number(query.jobId));
    clauses.push(`l.job_id = $${values.length}`);
  }
  if (String(query.hideDuplicates).toLowerCase() === 'true') {
    clauses.push('l.is_duplicate = FALSE');
  }

  return { where: clauses.join(' AND '), values };
}

function leadSelect(where) {
  return `SELECT ${LEAD_FIELDS}
    FROM scraped_leads l
    INNER JOIN scraping_jobs j ON j.id = l.job_id
    WHERE ${where}`;
}

function getLeadId(req) {
  return /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : null;
}

async function listLeads(req, res) {
  const filters = buildLeadFilters(req.query, req.user.id);
  if (filters.error) {
    return res.status(400).json({ success: false, message: filters.error });
  }
  try {
    await ensureLeadPipelineColumns();
    const { rows } = await pool.query(
      `${leadSelect(filters.where)} ORDER BY l.created_at DESC, l.id DESC`,
      filters.values
    );
    return res.status(200).json({ success: true, leads: rows });
  } catch (error) {
    console.error('[listLeads]', error.message);
    return res.status(500).json({ success: false, message: 'Failed to load leads.' });
  }
}

async function createLead(req, res) {
  const body = req.body || {};
  const {
    business_name: businessName,
    city,
    address,
    website,
    owner_email: ownerEmail,
    hr_email: hrEmail,
    owner_phone: ownerPhone,
    hr_phone: hrPhone,
    ai_summary: aiSummary,
    pipeline_stage: requestedStage = 'new',
  } = body;

  if (typeof businessName !== 'string' || !businessName.trim()) {
    return res.status(400).json({ success: false, message: 'Business name is required.' });
  }
  if (businessName.trim().length > 300 || !STAGES.has(String(requestedStage).toLowerCase())) {
    return res.status(400).json({ success: false, message: 'Invalid business name or pipeline stage.' });
  }
  const optionalFields = [city, address, website, ownerEmail, hrEmail, ownerPhone, hrPhone, aiSummary];
  if (optionalFields.some(value => value !== undefined && value !== null && typeof value !== 'string')) {
    return res.status(400).json({ success: false, message: 'Lead details must be text.' });
  }
  if (
    (city && city.length > 100)
    || (website && website.length > 500)
    || (ownerEmail && ownerEmail.length > 200)
    || (hrEmail && hrEmail.length > 200)
    || (ownerPhone && ownerPhone.length > 50)
    || (hrPhone && hrPhone.length > 50)
  ) {
    return res.status(400).json({ success: false, message: 'One or more lead details exceed the allowed length.' });
  }

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const { rows: jobs } = await client.query(
      `SELECT id FROM scraping_jobs
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [req.user.id]
    );
    let jobId;
    if (jobs.length) {
      jobId = jobs[0].id;
    } else {
      const location = typeof city === 'string' && city.trim() ? city.trim() : 'Unspecified';
      const { rows: manualJobs } = await client.query(
        `INSERT INTO scraping_jobs (user_id, keyword, location, search_query, status)
         VALUES ($1, 'Manual lead entry', $2, 'Manual lead entry', 'completed')
         RETURNING id`,
        [req.user.id, location]
      );
      jobId = manualJobs[0].id;
    }

    const { rows } = await client.query(
      `INSERT INTO scraped_leads (
         job_id, user_id, business_name, city, address, website,
         owner_email, hr_email, owner_phone, hr_phone, service_summary,
         pipeline_stage, pipeline_status, crawl_status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, 'skipped')
       RETURNING *`,
      [
        jobId,
        req.user.id,
        businessName.trim(),
        city?.trim() || null,
        address?.trim() || null,
        website?.trim() || null,
        ownerEmail?.trim() || null,
        hrEmail?.trim() || null,
        ownerPhone?.trim() || null,
        hrPhone?.trim() || null,
        aiSummary?.trim() || null,
        String(requestedStage).toLowerCase(),
      ]
    );
    await client.query('COMMIT');
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[createLead] Rollback failed:', rollbackError.message);
      }
    }
    console.error('[createLead]', error.message);
    return res.status(500).json({ success: false, message: 'Failed to create lead.' });
  } finally {
    if (client) client.release();
  }
}

async function updateLeadStage(req, res) {
  const id = getLeadId(req);
  const stage = typeof req.body?.stage === 'string' ? req.body.stage.toLowerCase() : '';
  if (!id || !STAGES.has(stage)) {
    return res.status(400).json({ success: false, message: 'A valid lead id and stage are required.' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE scraped_leads l
       SET pipeline_stage = $1, pipeline_status = $1
       WHERE l.id = $2 AND l.user_id = $3 AND l.is_archived = FALSE
         AND EXISTS (
           SELECT 1 FROM scraping_jobs j
           WHERE j.id = l.job_id AND j.user_id = $3
         )
       RETURNING l.*`,
      [stage, id, req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Lead not found.' });
    }
    return res.status(200).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('[updateLeadStage]', error.message);
    return res.status(500).json({ success: false, message: 'Failed to update lead stage.' });
  }
}

async function updateLeadMeta(req, res) {
  const id = getLeadId(req);
  const { tags, notes } = req.body || {};
  if (!id || !Array.isArray(tags) || tags.some(tag => typeof tag !== 'string') || typeof notes !== 'string') {
    return res.status(400).json({ success: false, message: 'Tags must be strings and notes must be text.' });
  }
  const cleanTags = [...new Set(tags.map(tag => tag.trim()).filter(Boolean))].slice(0, 50);
  if (cleanTags.some(tag => tag.length > 64) || notes.length > 10000) {
    return res.status(400).json({ success: false, message: 'Tags or notes exceed the allowed length.' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE scraped_leads l
       SET tags = $1::TEXT[], notes = $2
       WHERE l.id = $3 AND l.user_id = $4 AND l.is_archived = FALSE
         AND EXISTS (
           SELECT 1 FROM scraping_jobs j
           WHERE j.id = l.job_id AND j.user_id = $4
         )
       RETURNING l.*`,
      [cleanTags, notes, id, req.user.id]
    );
    if (!rows.length) {
      return res.status(404).json({ success: false, message: 'Lead not found.' });
    }
    return res.status(200).json({ success: true, data: rows[0] });
  } catch (error) {
    console.error('[updateLeadMeta]', error.message);
    return res.status(500).json({ success: false, message: 'Failed to update lead details.' });
  }
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function duplicateKeys(lead) {
  const keys = [];
  const business = normalizeText(lead.business_name);
  const city = normalizeText(lead.city);
  if (business && city) keys.push(`business:${business}:${city}`);
  for (const value of [lead.owner_email, lead.hr_email]) {
    const email = String(value || '').trim().toLowerCase();
    if (email) keys.push(`email:${email}`);
  }
  for (const value of [lead.owner_phone, lead.hr_phone]) {
    const phone = String(value || '').replace(/\D/g, '');
    if (phone) keys.push(`phone:${phone}`);
  }
  return keys;
}

async function deduplicateLeads(req, res) {
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const { rows: leads } = await client.query(
      `SELECT l.*
       FROM scraped_leads l
       INNER JOIN scraping_jobs j ON j.id = l.job_id
       WHERE l.user_id = $1 AND j.user_id = $1 AND l.is_archived = FALSE
       ORDER BY l.created_at ASC, l.id ASC
       FOR UPDATE OF l`,
      [req.user.id]
    );
    const parent = leads.map((_, index) => index);
    const find = index => {
      while (parent[index] !== index) {
        parent[index] = parent[parent[index]];
        index = parent[index];
      }
      return index;
    };
    const union = (left, right) => {
      const leftRoot = find(left);
      const rightRoot = find(right);
      if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot;
    };
    const firstByKey = new Map();
    leads.forEach((lead, index) => {
      duplicateKeys(lead).forEach(key => {
        if (firstByKey.has(key)) union(index, firstByKey.get(key));
        else firstByKey.set(key, index);
      });
    });

    const groups = new Map();
    leads.forEach((lead, index) => {
      const root = find(index);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(lead);
    });

    const contactFields = [
      'owner_name', 'owner_email', 'owner_phone', 'owner_email_score', 'owner_phone_score',
      'hr_name', 'hr_email', 'hr_phone', 'hr_email_score', 'hr_phone_score',
    ];
    let mergedCount = 0;
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const [primary, ...duplicates] = group;
      for (const duplicate of duplicates) {
        for (const field of contactFields) {
          if (primary[field] == null || (typeof primary[field] === 'string' && !primary[field].trim())) {
            primary[field] = duplicate[field];
          }
        }
        if (!duplicate.is_duplicate) mergedCount += 1;
        await client.query(
          'UPDATE scraped_leads SET is_duplicate = TRUE WHERE id = $1 AND user_id = $2',
          [duplicate.id, req.user.id]
        );
      }
      const assignments = contactFields.map((field, index) => `${field} = $${index + 1}`).join(', ');
      await client.query(
        `UPDATE scraped_leads
         SET ${assignments}, is_duplicate = FALSE
         WHERE id = $${contactFields.length + 1} AND user_id = $${contactFields.length + 2}`,
        [...contactFields.map(field => primary[field]), primary.id, req.user.id]
      );
    }

    const { rows: countRows } = await client.query(
      `SELECT COUNT(*)::INTEGER AS count
       FROM scraped_leads l
       INNER JOIN scraping_jobs j ON j.id = l.job_id
       WHERE l.user_id = $1 AND j.user_id = $1
         AND l.is_archived = FALSE AND l.is_duplicate = FALSE`,
      [req.user.id]
    );
    await client.query('COMMIT');
    return res.status(200).json({
      success: true,
      data: { mergedCount, remainingCount: countRows[0].count },
    });
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[deduplicateLeads] Rollback failed:', rollbackError.message);
      }
    }
    console.error('[deduplicateLeads]', error.message);
    return res.status(500).json({ success: false, message: 'Failed to deduplicate leads.' });
  } finally {
    if (client) client.release();
  }
}

function csvCell(value) {
  const text = Array.isArray(value) ? value.join(', ') : value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

async function exportLeads(req, res) {
  const filters = buildLeadFilters(req.query, req.user.id);
  if (filters.error) {
    return res.status(400).json({ success: false, message: filters.error });
  }
  try {
    const { rows } = await pool.query(
      `${leadSelect(filters.where)} ORDER BY l.created_at DESC, l.id DESC`,
      filters.values
    );
    const headers = [
      'Business Name', 'City', 'Address', 'Website', 'Owner Email', 'HR Email',
      'Owner Phone', 'HR Phone', 'Predicted Role', 'Confidence', 'Stage', 'Tags',
      'Notes', 'AI Summary',
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="leads.csv"');
    res.write(`${headers.map(csvCell).join(',')}\r\n`);
    for (const lead of rows) {
      res.write(`${[
        lead.business_name,
        lead.city,
        lead.address,
        lead.website,
        lead.owner_email,
        lead.hr_email,
        lead.owner_phone,
        lead.hr_phone,
        lead.predicted_role,
        lead.confidence,
        lead.pipeline_stage,
        lead.tags,
        lead.notes,
        lead.ai_summary,
      ].map(csvCell).join(',')}\r\n`);
    }
    return res.end();
  } catch (error) {
    console.error('[exportLeads]', error.message);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, message: 'Failed to export leads.' });
    }
    return res.destroy(error);
  }
}

module.exports = {
  listLeads,
  createLead,
  updateLeadStage,
  updateLeadMeta,
  deduplicateLeads,
  exportLeads,
};

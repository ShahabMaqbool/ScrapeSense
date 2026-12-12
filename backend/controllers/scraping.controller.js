'use strict';
const pool      = require('../config/db');
const { runJob } = require('../services/scraping/jobWorker');
const { getIO }  = require('../socket');
require('dotenv').config();

// ════════════════════════════════════════════════════════
// CREATE JOB — POST /api/scraping/jobs
// ════════════════════════════════════════════════════════
const createJob = async (req, res) => {
  try {
    const { keyword, location } = req.body;

    if (!keyword || !keyword.trim()) {
      return res.status(400).json({ success: false, message: 'Keyword is required.' });
    }
    if (!location || !location.trim()) {
      return res.status(400).json({ success: false, message: 'Location is required.' });
    }

    const kw   = keyword.trim();
    const loc  = location.trim();
    const user = req.user;

    // Check quota
    if (user.scraping_used >= user.scraping_quota) {
      return res.status(429).json({
        success: false,
        message: 'Monthly scraping quota exhausted. Upgrade to Premium for more.',
        data: { used: user.scraping_used, limit: user.scraping_quota },
      });
    }

    // Check for a running job (one at a time per user)
    const { rows: running } = await pool.query(
      `SELECT id FROM scraping_jobs
       WHERE user_id = $1 AND status IN ('pending', 'running')`,
      [user.id]
    );

    if (running.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'You already have a job running. Wait for it to finish before starting a new one.',
        data: { running_job_id: running[0].id },
      });
    }

    // Create job record
    const { rows } = await pool.query(
      `INSERT INTO scraping_jobs (user_id, keyword, location, search_query, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING *`,
      [user.id, kw, loc, `${kw} in ${loc}`]
    );

    const job = rows[0];

    // Fire job worker asynchronously — do NOT await
    // This returns the HTTP response immediately while the job runs in background
    setImmediate(() => {
      runJob(job, getIO()).catch(err => {
        console.error(`[Job ${job.id}] Unhandled worker error:`, err.message);
      });
    });

    return res.status(201).json({
      success: true,
      message: 'Scraping job started.',
      data: {
        job_id:   job.id,
        keyword:  job.keyword,
        location: job.location,
        status:   job.status,
      },
    });
  } catch (err) {
    console.error('[createJob]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════
// LIST JOBS — GET /api/scraping/jobs
// ════════════════════════════════════════════════════════
const listJobs = async (req, res) => {
  try {
    const { page = 1, limit = 10, status } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let where  = 'WHERE user_id = $1';
    const params = [req.user.id];

    if (status) {
      params.push(status);
      where += ` AND status = $${params.length}`;
    }

    const { rows: jobs } = await pool.query(
      `SELECT id, keyword, location, status, total_found,
              total_crawled, leads_extracted, error_message,
              started_at, completed_at, created_at
       FROM scraping_jobs
       ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, parseInt(limit), offset]
    );

    const { rows: countRows } = await pool.query(
      `SELECT COUNT(*) FROM scraping_jobs ${where}`, params
    );

    return res.status(200).json({
      success: true,
      data: {
        jobs,
        pagination: {
          total: parseInt(countRows[0].count),
          page:  parseInt(page),
          limit: parseInt(limit),
        },
      },
    });
  } catch (err) {
    console.error('[listJobs]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════
// GET JOB — GET /api/scraping/jobs/:id
// ════════════════════════════════════════════════════════
const getJob = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM scraping_jobs WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Job not found.' });
    }

    return res.status(200).json({ success: true, data: rows[0] });
  } catch (err) {
    console.error('[getJob]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════
// GET JOB RESULTS — GET /api/scraping/jobs/:id/results
// ════════════════════════════════════════════════════════
const getJobResults = async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const jobId  = req.params.id;

    // Verify job ownership
    const { rows: jobRows } = await pool.query(
      'SELECT id FROM scraping_jobs WHERE id = $1 AND user_id = $2',
      [jobId, req.user.id]
    );
    if (jobRows.length === 0) {
      return res.status(404).json({ success: false, message: 'Job not found.' });
    }

    const { rows: leads } = await pool.query(
      `SELECT id, business_name, address, city, website,
              google_phone, google_rating, industry,
              owner_email, owner_phone, owner_email_score, owner_phone_score,
              hr_email, hr_phone, hr_email_score, hr_phone_score,
              service_summary, summary_source,
              crawl_status, pipeline_status, created_at
       FROM scraped_leads
       WHERE job_id = $1
       ORDER BY
         -- Sort by quality: leads with both owner + HR first
         (CASE WHEN owner_email IS NOT NULL THEN 1 ELSE 0 END +
          CASE WHEN hr_email    IS NOT NULL THEN 1 ELSE 0 END) DESC,
         created_at ASC
       LIMIT $2 OFFSET $3`,
      [jobId, parseInt(limit), offset]
    );

    const { rows: countRows } = await pool.query(
      'SELECT COUNT(*) FROM scraped_leads WHERE job_id = $1', [jobId]
    );

    return res.status(200).json({
      success: true,
      data: {
        leads,
        pagination: {
          total: parseInt(countRows[0].count),
          page:  parseInt(page),
          limit: parseInt(limit),
        },
      },
    });
  } catch (err) {
    console.error('[getJobResults]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════
// CANCEL JOB — DELETE /api/scraping/jobs/:id
// ════════════════════════════════════════════════════════
const cancelJob = async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE scraping_jobs
       SET status = 'cancelled', completed_at = NOW()
       WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'running')
       RETURNING id`,
      [req.params.id, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Job not found or cannot be cancelled (already completed/failed).',
      });
    }

    // Notify via socket
    const io = getIO();
    if (io) io.to(`job:${rows[0].id}`).emit('job:cancelled', { jobId: rows[0].id });

    return res.status(200).json({ success: true, message: 'Job cancelled.' });
  } catch (err) {
    console.error('[cancelJob]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

// ════════════════════════════════════════════════════════
// GET SCRAPING STATS — GET /api/scraping/stats
// ════════════════════════════════════════════════════════
const getStats = async (req, res) => {
  try {
    const userId = req.user.id;

    const { rows } = await pool.query(
      `SELECT
         COUNT(*)                                             AS total_jobs,
         COUNT(*) FILTER (WHERE status = 'completed')        AS completed_jobs,
         COUNT(*) FILTER (WHERE status = 'failed')           AS failed_jobs,
         COALESCE(SUM(leads_extracted), 0)                   AS total_leads,
         COALESCE(AVG(leads_extracted)
           FILTER (WHERE status = 'completed'), 0)           AS avg_leads_per_job,
         MAX(created_at)                                      AS last_job_at
       FROM scraping_jobs WHERE user_id = $1`,
      [userId]
    );

    const { rows: contactStats } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE owner_email IS NOT NULL) AS with_owner_email,
         COUNT(*) FILTER (WHERE hr_email    IS NOT NULL) AS with_hr_email,
         COUNT(*) FILTER (WHERE owner_phone IS NOT NULL) AS with_owner_phone,
         COUNT(*) FILTER (WHERE service_summary IS NOT NULL AND service_summary != '') AS with_summary
       FROM scraped_leads WHERE user_id = $1`,
      [userId]
    );

    return res.status(200).json({
      success: true,
      data: { ...rows[0], ...contactStats[0] },
    });
  } catch (err) {
    console.error('[getStats]', err.message);
    return res.status(500).json({ success: false, message: 'Server error.' });
  }
};

module.exports = { createJob, listJobs, getJob, getJobResults, cancelJob, getStats };
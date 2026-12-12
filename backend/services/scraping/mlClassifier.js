'use strict';
/**
 * ML Classifier Bridge  (Node  ->  python/classify.py)
 *
 * Sends the contacts found on ONE website to the trained hybrid model and returns, per contact:
 *   { value, label, role, confidence, source }
 *   label = owner_email | hr_email | owner_phone | hr_phone | other
 *
 * Safe by design:
 *   - python is spawned WITHOUT a shell (no command injection); data goes through stdin only
 *   - a missing Python / missing script / crash / timeout never crashes the scraping job:
 *     we fall back to the same clear email-prefix rules the Python model uses
 */

const { spawn } = require('child_process');
const path = require('path');
require('dotenv').config();

const PYTHON_PATH  = process.env.PYTHON_PATH || 'python';
// backend/services/scraping  ->  ../../../python/classify.py   (project root /python)
const SCRIPT_PATH  = process.env.ML_SCRIPT_PATH ||
  path.resolve(__dirname, '../../../python/classify.py');
const TIMEOUT_MS   = 20000;
const MAX_CONTACTS = 500;
const MAX_OUTPUT   = 5 * 1024 * 1024; // 5 MB safety cap on Python's output

/**
 * @param {Array}  contacts       crawler contexts (see webCrawler.js: value, type, block_text, nearest_heading, url)
 * @param {string} websiteDomain  e.g. "techvista.com.pk"
 * @returns {Promise<Array>}      one result per input contact, same order
 */
async function classifyContacts(contacts, websiteDomain = '') {
  if (!Array.isArray(contacts) || contacts.length === 0) return [];

  const payload = contacts.slice(0, MAX_CONTACTS).map(c => toModelInput(c, websiteDomain));

  try {
    const results = await callPython(payload);
    if (!Array.isArray(results) || results.length !== payload.length) {
      throw new Error(`classifier returned ${results && results.length} results for ${payload.length} contacts`);
    }
    return applyMailboxRules(results, payload);
  } catch (err) {
    console.warn('[MLClassifier] Python classifier unavailable, using prefix rules only:', err.message);
    return applyMailboxRules(fallbackRules(payload), payload);
  }
}

function applyMailboxRules(results, payload) {
  const hrPrefixes = new Set(['careers', 'hr', 'jobs', 'talent', 'recruit']);
  const genericPrefixes = new Set(['info', 'support']);

  return results.map((result, index) => {
    const contact = payload[index];
    if (contact.contact_type !== 'email') return result;

    const prefix = contact.contact_value
      .split('@')[0]
      .split('+')[0]
      .toLowerCase()
      .replace(/[._-]/g, '');

    if (hrPrefixes.has(prefix)) {
      return { ...result, label: 'hr_email', role: 'hr', confidence: 1, source: 'rule_override' };
    }
    if (genericPrefixes.has(prefix)) {
      return { ...result, label: 'other', role: 'other', confidence: 0.5, source: 'rule_override' };
    }
    return result;
  });
}

/** Map one crawler context to the exact column names the model was trained on. */
function toModelInput(c, websiteDomain) {
  return {
    domain:           websiteDomain || '',
    contact_type:     c.type === 'phone' ? 'phone' : 'email',
    contact_value:    String(c.value || ''),
    surrounding_text: String(c.block_text || ''),
    nearest_heading:  String(c.nearest_heading || ''),
    source_url:       String(c.url || ''),
  };
}

function callPython(payload) {
  return new Promise((resolve, reject) => {
    const proc = spawn(PYTHON_PATH, [SCRIPT_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };

    const timer = setTimeout(() => {
      proc.kill();
      done(reject, new Error('Python classifier timed out'));
    }, TIMEOUT_MS);

    proc.on('error', err => done(reject, err));          // e.g. python not installed (ENOENT)
    proc.stdin.on('error', () => {});                     // ignore EPIPE if python exits early

    proc.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8');
      if (stdout.length > MAX_OUTPUT) { proc.kill(); done(reject, new Error('classifier output too large')); }
    });
    proc.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });

    proc.on('close', code => {
      if (code !== 0) {
        return done(reject, new Error(`python exited with ${code}: ${stderr.slice(0, 300)}`));
      }
      try {
        const parsed = JSON.parse(stdout.trim());
        if (parsed.error) return done(reject, new Error(parsed.error));
        done(resolve, parsed.results);
      } catch {
        done(reject, new Error(`python returned invalid JSON: ${stdout.slice(0, 200)}`));
      }
    });

    proc.stdin.write(JSON.stringify({ contacts: payload }), 'utf8');
    proc.stdin.end();
  });
}

// ─── Fallback: same clear prefix rules as python/ml_core.py (keep both lists in sync) ───
const HR_KEYS    = new Set(['hr', 'careers', 'career', 'jobs', 'job', 'talent', 'recruit', 'recruiting',
                            'recruitment', 'hiring', 'humanresources', 'hrteam']);
const OWNER_KEYS = new Set(['ceo', 'founder', 'cofounder', 'owner', 'managingdirector']);

function fallbackRules(payload) {
  return payload.map(c => {
    let role = 'other';
    if (c.contact_type === 'email' && c.contact_value.includes('@')) {
      const prefix = c.contact_value.split('@')[0].split('+')[0].toLowerCase().replace(/[._-]/g, '');
      if (HR_KEYS.has(prefix)) role = 'hr';
      else if (OWNER_KEYS.has(prefix)) role = 'owner';
    }
    return {
      value:      c.contact_value,
      role,
      label:      role === 'other' ? 'other' : `${role}_${c.contact_type}`,
      confidence: role === 'other' ? 0.5 : 1.0,
      source:     'rule_fallback',
    };
  });
}

module.exports = { classifyContacts, toModelInput, fallbackRules };

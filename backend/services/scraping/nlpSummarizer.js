'use strict';
/**
 * NLP Business Service Summarizer
 * Generates a 2-sentence summary of what a business does.
 * 
 * Provider priority:
 *   1. OpenAI GPT-4o-mini (if OPENAI_API_KEY is set)
 *   2. Rule-based extraction (always available, no API key needed)
 */

const { URL } = require('url');
require('dotenv').config();

let openaiClient = null;

function getOpenAI() {
  if (openaiClient) return openaiClient;
  if (!process.env.OPENAI_API_KEY) return null;
  try {
    const { OpenAI } = require('openai');
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    return openaiClient;
  } catch {
    return null;
  }
}

/**
 * Generate a 2-sentence business service summary.
 * @param {string} businessName  e.g. "Techvista Solutions"
 * @param {string} rawText       scraped page text (may be long)
 * @param {string} website       business website URL
 * @returns {{ summary: string, source: string }}
 */
async function summarizeBusiness(businessName, rawText, website = '') {
  // Trim rawText to reasonable length for token efficiency
  const text = cleanText(rawText).slice(0, 2000);

  if (!text && !businessName) {
    return { summary: '', source: 'none' };
  }

  // Try OpenAI
  const openai = getOpenAI();
  if (openai && text.length > 50) {
    try {
      const result = await callOpenAI(openai, businessName, text);
      if (result) return { summary: result, source: 'openai' };
    } catch (err) {
      console.warn('[NLPSummarizer] OpenAI failed, using rule-based:', err.message);
    }
  }

  // Fallback: rule-based extraction
  const summary = ruleBasedSummary(businessName, text, website);
  return { summary, source: summary ? 'rule_based' : 'none' };
}

/**
 * Call OpenAI with a structured prompt for 2-sentence summaries.
 */
async function callOpenAI(openai, businessName, text) {
  const prompt = `You are extracting business service information.

Business: ${businessName}
Website text: ${text}

Write exactly 2 short sentences (max 40 words total) describing:
1. What this business does (their main product or service)
2. Who they serve or what makes them notable

Be specific. Do not use the business name in the summary. Do not add anything else.`;

  const response = await openai.chat.completions.create({
    model:       'gpt-4o-mini',
    messages:    [{ role: 'user', content: prompt }],
    max_tokens:  100,
    temperature: 0.3,
  });

  const result = response.choices?.[0]?.message?.content?.trim();
  return result && result.length > 10 ? result : null;
}

/**
 * Rule-based summary extraction from scraped text.
 * Uses heuristics to find service descriptions on the page.
 */
function ruleBasedSummary(businessName, text, website) {
  if (!text) return '';

  const sentences = text
    .replace(/\n+/g, ' ')
    .split(/[.!?]+/)
    .map(s => s.trim())
    .filter(s => s.length > 30 && s.length < 200);

  // Score sentences by how likely they are to describe services
  const SERVICE_KEYWORDS = [
    'provide', 'offer', 'specialize', 'deliver', 'develop', 'build',
    'create', 'design', 'manufacture', 'service', 'solution', 'expert',
    'leading', 'professional', 'dedicated', 'focus', 'help', 'assist',
  ];

  const NOISE_WORDS = [
    'cookie', 'privacy policy', 'terms', 'copyright', 'reserved',
    'login', 'sign in', 'subscribe', 'newsletter', 'follow us',
    'facebook', 'twitter', 'instagram', 'linkedin', 'youtube',
  ];

  const scored = sentences
    .filter(s => !NOISE_WORDS.some(n => s.toLowerCase().includes(n)))
    .map(s => {
      let score = 0;
      const lower = s.toLowerCase();
      for (const kw of SERVICE_KEYWORDS) {
        if (lower.includes(kw)) score++;
      }
      return { s, score };
    })
    .sort((a, b) => b.score - a.score);

  // Take top 2 unique sentences
  const top = scored.slice(0, 2).map(x => x.s);
  if (top.length === 0) return '';

  return top.join('. ').trim() + '.';
}

/**
 * Clean raw page text: remove excess whitespace, URLs, special chars.
 */
function cleanText(text) {
  if (!text) return '';
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\w\s.,!?:;\-'"/()]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

module.exports = { summarizeBusiness };

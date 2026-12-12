'use strict';
/**
 * Scraping Job Worker
 * Runs the business pipeline alongside a parallel search-engine
 * website scraping step to extract contacts, emails, links, and summaries.
 */

const pool                        = require('../../config/db');
const { searchBusinesses, normalizeBusiness } = require('./googleMaps');
const { crawlWebsite, searchWebPages }      = require('./webCrawler');
const { classifyContacts }          = require('./mlClassifier');
const { summarizeBusiness }         = require('./nlpSummarizer');
const { URL }                     = require('url');
require('dotenv').config();

const CRAWL_DELAY = parseInt(process.env.CRAWL_DELAY_MS || '300', 10);
const BLOCKED_WEBSITE_HOSTS = new Set([
  'britannica.com', 'computerhope.com', 'tutorialspoint.com', 'simplilearn.com',
  'techspot.com', 'microsoft.com', 'github.com', 'wikipedia.org',
]);

async function runJob(job, io) {
  const jobId  = job.id;
  const userId = job.user_id;

  const emit = (event, data) => {
    if (io) io.to(`job:${jobId}`).emit(event, data);
  };

  const log = (message, type = 'info') => {
    const entry = { timestamp: new Date().toISOString(), message, type };
    emit('job:log', entry);
    console.log(`[Job ${jobId}] ${message}`);
  };

  try {
    await updateJob(jobId, { status: 'running', started_at: new Date() });
    emit('job:started', { jobId, status: 'running' });
    emitProgress(emit, 0, 'Starting scraping job...');

    // ══════════════════════════════════════════════════════
    // PHASE 1: Business Search + Parallel Web Search Pages
    // ══════════════════════════════════════════════════════
    log(`Searching businesses & web pages: "${job.search_query}"`);
    emitProgress(emit, 5, 'Searching businesses & search engine results...');

    const [mapsResult, webSearchResult] = await Promise.allSettled([
      searchBusinesses(job.keyword, job.location),
      searchWebPages(job.keyword, job.location, 6),
    ]);

    const rawPlaces   = mapsResult.status === 'fulfilled' ? mapsResult.value : [];
    const searchPages = webSearchResult.status === 'fulfilled' ? webSearchResult.value : [];

    const businesses = await Promise.all(
      rawPlaces.map(place => normalizeBusiness(place))
    );

    const totalDiscovered = businesses.length + searchPages.length;
    await updateJob(jobId, { total_found: totalDiscovered });
    emit('job:maps_done', { total: totalDiscovered });
    log(`Found ${businesses.length} business profiles and ${searchPages.length} search-engine pages`);
    emitProgress(emit, 20, `Found ${totalDiscovered} targets. Starting crawl...`);

    if (totalDiscovered === 0) {
      await finishJob(jobId, 'completed', { leads_extracted: 0 });
      emit('job:complete', { jobId, leadsExtracted: 0 });
      return;
    }

    // ══════════════════════════════════════════════════════
    // PHASE 2 + 3 + 4: Crawl -> Classify -> Summarize
    // ══════════════════════════════════════════════════════
    const allLeads   = [];
    const seenHosts  = new Set();
    const seenNames  = new Set();
    let   crawledNum = 0;

    for (const biz of businesses) {
      crawledNum++;
      const host = extractHost(biz.website);
      if (host) seenHosts.add(host);
      seenNames.add(normalizeBizKey(biz.business_name));

      const progressPct = 20 + Math.round((crawledNum / totalDiscovered) * 60);
      log(`[${crawledNum}/${totalDiscovered}] Crawling: ${biz.business_name}`);
      emitProgress(emit, progressPct, `Crawling: ${biz.business_name}`);

      const lead = await processTarget({
        jobId,
        userId,
        businessName: biz.business_name,
        address: biz.address,
        city: biz.city,
        website: biz.website,
        googlePlaceId: biz.google_place_id,
        googlePhone: biz.google_phone,
        discoveredEmail: biz.email || '',
        googleRating: biz.google_rating,
        googleTotalReviews: biz.google_total_reviews,
        industry: biz.industry,
        sourceUrl: biz.website,
        fallbackText: biz.snippet || '',
        log,
      });

      allLeads.push(lead);
      emit('job:lead_preview', {
        business_name: lead.business_name,
        owner_email:   lead.owner_email,
        hr_email:      lead.hr_email,
        owner_phone:   lead.owner_phone,
      });

      if (biz.website && crawledNum < totalDiscovered && CRAWL_DELAY > 0) {
        await sleep(CRAWL_DELAY);
      }
    }

    // Parallel search-engine website crawling
    const parallelTargets = searchPages.filter(page => {
      const h = page.host || extractHost(page.url);
      const n = normalizeBizKey(page.business_name);
      if ((h && seenHosts.has(h)) || (n && seenNames.has(n))) return false;
      if (h) seenHosts.add(h);
      if (n) seenNames.add(n);
      return true;
    });

    const parallelOutcomes = await Promise.allSettled(
      parallelTargets.map(async (page) => {
        crawledNum++;
        const progressPct = 20 + Math.round((crawledNum / totalDiscovered) * 60);
        log(`[${crawledNum}/${totalDiscovered}] Parallel web crawl: ${page.business_name} (${page.url})`);
        emitProgress(emit, progressPct, `Crawling search result: ${page.business_name}`);

        return processTarget({
          jobId,
          userId,
          businessName: page.business_name,
          address: job.location || '',
          city: job.location || '',
          website: page.url,
          googlePlaceId: '',
          googlePhone: page.phone || '',
          discoveredEmail: page.email || '',
          googleRating: null,
          googleTotalReviews: 0,
          industry: job.keyword || 'Business',
          sourceUrl: page.url,
          fallbackText: page.snippet || '',
          log,
        });
      })
    );

    for (const outcome of parallelOutcomes) {
      if (outcome.status === 'fulfilled' && outcome.value) {
        allLeads.push(outcome.value);
        emit('job:lead_preview', {
          business_name: outcome.value.business_name,
          owner_email:   outcome.value.owner_email,
          hr_email:      outcome.value.hr_email,
          owner_phone:   outcome.value.owner_phone,
        });
      }
    }

    // ══════════════════════════════════════════════════════
    // PHASE 5: Persist all leads to DB
    // ══════════════════════════════════════════════════════
    emitProgress(emit, 88, 'Saving leads to database...');
    log('Saving leads to database...');

    let savedCount = 0;
    for (const lead of allLeads) {
      try {
        await insertLead(lead);
        savedCount++;
      } catch (err) {
        log(`  DB insert failed for ${lead.business_name}: ${err.message}`, 'error');
      }
    }

    await pool.query(
      'UPDATE users SET scraping_used = scraping_used + $1 WHERE id = $2',
      [1, userId]
    );

    await finishJob(jobId, 'completed', {
      leads_extracted: savedCount,
      total_crawled:   crawledNum,
    });

    emitProgress(emit, 100, `Complete! ${savedCount} leads extracted.`);
    emit('job:complete', { jobId, leadsExtracted: savedCount });
    log(`Job ${jobId} completed. ${savedCount} leads saved.`);

  } catch (err) {
    console.error(`[Job ${jobId}] Fatal error:`, err.message);
    await finishJob(jobId, 'failed', { error_message: err.message });
    emit('job:failed', { jobId, error: err.message });
  }
}

async function processTarget({
  jobId,
  userId,
  businessName,
  address,
  city,
  website,
  googlePlaceId,
  googlePhone,
  discoveredEmail,
  googleRating,
  googleTotalReviews,
  industry,
  sourceUrl,
  fallbackText,
  log,
}) {
  let crawlResult  = { emails: [], phones: [], rawText: '', pageContexts: [], error: null };
  let crawlStatus  = 'skipped';
  let crawlError   = null;
  let sourceDomain = '';

  if (!website && businessName) {
    try {
      const lookupCity = String(city || address || 'Pakistan').split(',')[0].trim();
      const lookupResults = await searchWebPages(
        businessName,
        lookupCity,
        4
      );
      const matchedResults = rankBusinessSearchResults(lookupResults, businessName, lookupCity);
      const bestResult = matchedResults[0] || null;

      if (bestResult) {
        website = bestResult.url || '';
        discoveredEmail = discoveredEmail || matchedResults.find(result => result.email)?.email || '';
        googlePhone = googlePhone || matchedResults.find(result => result.phone)?.phone || '';
        fallbackText = [
          fallbackText,
          ...matchedResults.slice(0, 3).map(result => result.snippet),
        ].filter(Boolean).join(' ').slice(0, 1800);
        if (website) {
          sourceUrl = website;
          log(`  Found website via targeted search: ${website}`);
        }
      }
    } catch (err) {
      log(`  Targeted website lookup failed: ${err.message}`, 'warn');
    }
  }

  if (website) {
    try {
      sourceDomain = extractHost(website);
      crawlResult  = await crawlWebsite(website);
      crawlStatus  = crawlResult.error ? 'failed' : 'crawled';
      crawlError   = crawlResult.error || null;
    } catch (err) {
      crawlStatus = 'failed';
      crawlError  = err.message;
      log(`  Crawl error: ${err.message}`, 'warn');
    }
  }

  fallbackText = cleanSummaryText(fallbackText);

  const allContacts = [...(crawlResult.pageContexts || [])];
  if (discoveredEmail && !allContacts.some(c => c.value === discoveredEmail)) {
    allContacts.push({ value: discoveredEmail, type: 'email', context: `${businessName} ${fallbackText}` });
  }
  if (googlePhone && !allContacts.some(c => c.value === googlePhone)) {
    allContacts.push({ value: googlePhone, type: 'phone', context: `${businessName} ${fallbackText}` });
  }

  const rawContacts = [
    ...new Set([
      ...(crawlResult.emails || []),
      ...(discoveredEmail ? [discoveredEmail] : []),
    ]),
  ].map(e => ({ value: e, type: 'email' })).concat(
    [
      ...new Set([
        ...(crawlResult.phones || []),
        ...(googlePhone ? [googlePhone] : []),
      ]),
    ].map(p => ({ value: p, type: 'phone' }))
  );

  let classified = [];
  if (allContacts.length > 0) {
    try {
      classified = await classifyContacts(allContacts, sourceDomain);
    } catch (err) {
      log(`  ML classification failed: ${err.message}`, 'warn');
    }
  }

  classified = enforceMailboxRoles(classified);
  const bestByRole = pickBestPerRole(classified);

  let serviceInfo = { summary: '', source: 'none' };
  const textForSummary = cleanSummaryText(crawlResult.rawText || fallbackText || '');
  if (textForSummary) {
    try {
      serviceInfo = await summarizeBusiness(businessName, textForSummary, website);
    } catch (err) {
      log(`  Summarization failed: ${err.message}`, 'warn');
    }
  }

  const anyCrawledEmail = (crawlResult.emails && crawlResult.emails[0]) || discoveredEmail || null;
  const anyCrawledPhone = googlePhone || (crawlResult.phones && crawlResult.phones[0]) || null;

  let ownerEmail = bestByRole.owner_email?.value || null;
  let hrEmail    = bestByRole.hr_email?.value || null;
  let ownerPhone = bestByRole.owner_phone?.value || null;
  let hrPhone    = bestByRole.hr_phone?.value || null;

  let ownerEmailScore = bestByRole.owner_email?.confidence ?? null;
  let hrEmailScore    = bestByRole.hr_email?.confidence ?? null;
  let ownerPhoneScore = bestByRole.owner_phone?.confidence ?? null;
  let hrPhoneScore    = bestByRole.hr_phone?.confidence ?? null;

  // Assign role and score only when an actual email or phone is present
  if (
    !ownerEmail &&
    !hrEmail &&
    anyCrawledEmail &&
    !/^(?:info|support)(?:[+._-][^@]*)?@/i.test(anyCrawledEmail)
  ) {
    if (/^(hr|jobs|career|careers|recruit|talent|hiring)@/i.test(anyCrawledEmail)) {
      hrEmail = anyCrawledEmail;
      hrEmailScore = 0.78;
    } else {
      ownerEmail = anyCrawledEmail;
      ownerEmailScore = /^(ceo|founder|director|admin|info|contact|hello|sales)@/i.test(anyCrawledEmail) ? 0.81 : 0.72;
    }
  }

  if (!ownerPhone && googlePhone && googlePhone !== hrPhone) {
    ownerPhone = googlePhone;
    ownerPhoneScore = 0.74;
  }

  if (!ownerPhone && !hrPhone && anyCrawledPhone) {
    ownerPhone = anyCrawledPhone;
    ownerPhoneScore = 0.74;
  }

  const hasRealContact = Boolean(ownerEmail || hrEmail || ownerPhone || hrPhone);
  if (!hasRealContact) {
    ownerEmailScore = null;
    hrEmailScore    = null;
    ownerPhoneScore = null;
    hrPhoneScore    = null;
  }

  const finalSummary =
    (serviceInfo.summary && serviceInfo.summary.trim()) ||
    buildNaturalSummary({
      businessName,
      industry,
      city,
      address,
      website,
      ownerEmail,
      hrEmail,
      ownerPhone,
      fallbackText,
    });

  const finalSummarySource =
    serviceInfo.summary && serviceInfo.summary.trim()
      ? serviceInfo.source || 'nlp'
      : 'enrichment';

  return {
    job_id:               jobId,
    user_id:              userId,
    business_name:        businessName,
    address,
    city,
    website,
    google_place_id:      googlePlaceId,
    google_phone:         googlePhone,
    google_rating:        googleRating,
    google_total_reviews: googleTotalReviews,
    industry,
    crawl_status:         crawlStatus,
    crawl_error:          crawlError,
    source_url:           sourceUrl,
    raw_contacts:         JSON.stringify(rawContacts),
    owner_name:           null,
    owner_email:          ownerEmail,
    owner_phone:          ownerPhone,
    owner_email_score:    ownerEmailScore,
    owner_phone_score:    ownerPhoneScore,
    hr_name:              null,
    hr_email:             hrEmail,
    hr_phone:             hrPhone,
    hr_email_score:       hrEmailScore,
    hr_phone_score:       hrPhoneScore,
    service_summary:      finalSummary,
    summary_source:       finalSummarySource,
  };
}

function buildNaturalSummary({ businessName, industry, city, address, website, ownerEmail, hrEmail, ownerPhone, fallbackText }) {
  const cleanFallback = cleanSummaryText(fallbackText);
  if (cleanFallback.length >= 35) {
    const clean = cleanFallback;
    return clean.length > 180 ? `${clean.slice(0, 177)}...` : clean;
  }

  const area = (address || city || 'Pakistan').split(',').slice(0, 2).join(', ').trim();
  const ind = industry || 'commercial';
  const focusMap = {
    'Real Estate': 'property sales, residential/commercial plots, and real estate consultancy',
    'Fitness': 'gym facilities, personal training, and fitness memberships',
    'Healthcare': 'clinical consultations and medical care services',
    'Education': 'academic programs and student training',
    'Business': 'client services and local business operations',
  };
  const focus = focusMap[ind] || `${ind.toLowerCase()} solutions and client services`;

  const contact = ownerEmail || hrEmail || ownerPhone || (website ? website.replace(/^https?:\/\//, '') : '');
  return contact
    ? `${businessName} operates in ${area}, offering ${focus}. Reachable via ${contact}.`
    : `${businessName} is an established ${ind.toLowerCase()} provider operating in ${area}, focusing on ${focus}.`;
}

function normalizeBizKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(motors|dealers|builders|associates|properties|solutions|technologies|systems|companies|houses|services)\b/g, s => s.slice(0, -1))
    .replace(/\s+/g, ' ')
    .trim();
}

function rankBusinessSearchResults(results, businessName, city) {
  const generic = new Set([
    'and', 'the', 'company', 'companies', 'business', 'businesses',
    'services', 'service', 'industry', 'group', 'limited', 'ltd', 'pvt',
    'llc', 'inc', 'corp', 'corporation', 'solutions', 'solution',
    'technologies', 'technology', 'tech', 'systems', 'system',
    'software', 'digital', 'web', 'internet', 'computer', 'development',
    'developer', 'consulting', 'consultancy', 'agency', 'media', 'online',
    'global', 'international', 'com', 'net', 'org', 'pk', 'co', 'io',
    'pakistan', 'lahore', 'islamabad', 'rawalpindi', 'karachi', 'faisalabad',
    'it', 'house', 'houses', 'clinic', 'clinics', 'hospital', 'hospitals',
    'medical', 'health', 'dental', 'restaurant', 'restaurants', 'pizza',
    'cafe', 'hotel', 'school', 'college', 'academy', 'university', 'gym',
    'fitness', 'store', 'shop', 'mart', 'petrol', 'pump', 'chowk',
    'exchange', 'transport', 'trading', 'center', 'centre',
  ]);
  const tokenize = text => String(text || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizeMatchToken);
  const nameTokens = tokenize(businessName)
    .filter(token => token.length >= 3 && !generic.has(token));
  const compactName = nameTokens.join('');
  const cityTokens = tokenize(city)
    .filter(token => token.length >= 3 && !['pakistan', 'city'].includes(token));

  return (results || [])
    .map((result, index) => {
      const title = result.title || result.business_name || '';
      const host = result.host || extractHost(result.url);
      if (isBlockedWebsiteHost(host)) return { ...result, score: 0, index };
      if (/^\s*(?:what\s+(?:is|are|does)|how\s+to\b|why\b|top\s+\d+\b|guide(?:\s+to|\s*:))/i.test(title)) {
        return { ...result, score: 0, index };
      }

      const titleTokens = new Set(tokenize(title));
      const domainTokens = new Set(tokenize(host));
      const pageTokens = new Set(tokenize(`${title} ${result.snippet || ''}`));
      const titleMatches = nameTokens.filter(token => titleTokens.has(token)).length;
      const domainMatches = nameTokens.filter(token => domainTokens.has(token)).length;
      const compactMatch = compactName.length >= 5 &&
        (titleTokens.has(compactName) || domainTokens.has(compactName));
      const compactDomainMatch = compactName.length >= 5 && domainTokens.has(compactName);
      const businessNameOnPage = nameTokens.length > 0 &&
        (nameTokens.every(token => pageTokens.has(token)) || pageTokens.has(compactName));
      const businessAndCityOnPage = businessNameOnPage &&
        cityTokens.length > 0 &&
        cityTokens.every(token => pageTokens.has(token));
      if (domainMatches === 0 && !compactDomainMatch && !businessAndCityOnPage) {
        return { ...result, score: 0, index };
      }

      const score = titleMatches * 2 + domainMatches * 3 + (compactMatch ? 3 : 0) +
        (businessAndCityOnPage && domainMatches === 0 ? 1 : 0);
      return { ...result, score, index };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .filter(result => result.score > 0)
    .map(({ score, index, ...result }) => result);
}

function normalizeMatchToken(token) {
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  return token.endsWith('s') && token.length > 4 ? token.slice(0, -1) : token;
}

function isBlockedWebsiteHost(host) {
  const normalized = String(host || '').replace(/^www\./i, '').toLowerCase().replace(/\.$/, '');
  return [...BLOCKED_WEBSITE_HOSTS].some(domain => normalized === domain || normalized.endsWith(`.${domain}`));
}

function enforceMailboxRoles(classified) {
  const hrPrefixes = new Set(['careers', 'hr', 'jobs', 'talent', 'recruit']);
  const genericPrefixes = new Set(['info', 'support']);

  return classified.map(contact => {
    const prefix = String(contact.value || '')
      .split('@')[0]
      .split('+')[0]
      .toLowerCase()
      .replace(/[._-]/g, '');
    if (hrPrefixes.has(prefix)) {
      return { ...contact, label: 'hr_email', role: 'hr', confidence: 1 };
    }
    if (genericPrefixes.has(prefix)) {
      return { ...contact, label: 'other', role: 'other', confidence: 0.5 };
    }
    return contact;
  });
}

function cleanSummaryText(text) {
  const navigationItem = '(?:home|about(?:\\s+us)?|services?|products?|solutions?|pricing|contact(?:\\s+us)?|careers?|jobs|blog|news|team|support|faq|login|sign\\s+in|register)';
  const joinedNavigation = /(?:home|about(?:us)?|services?|products?|solutions?|pricing|contact(?:us)?|careers?|jobs|blog|news|team|support|faq|login|signin|register){3,}/gi;
  const spacedNavigation = new RegExp(
    `\\b${navigationItem}(?:(?:\\s*[|/>»·-]\\s*|\\s+)${navigationItem}){1,}\\b`,
    'gi'
  );

  return String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(joinedNavigation, ' ')
    .replace(spacedNavigation, ' ')
    .replace(/\bskip to (?:main )?content\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHost(rawUrl) {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function emitProgress(emit, percent, message) {
  emit('job:progress', { percent, message });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function pickBestPerRole(classified) {
  const roles = ['owner_email', 'hr_email', 'owner_phone', 'hr_phone'];
  const best  = {};

  for (const role of roles) {
    const forRole = classified.filter(c => c.label === role);
    if (forRole.length === 0) continue;
    best[role] = forRole.reduce((a, b) => b.confidence > a.confidence ? b : a);
  }

  return best;
}

async function updateJob(jobId, fields) {
  const keys   = Object.keys(fields);
  const values = Object.values(fields);
  const sets   = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
  values.push(jobId);
  await pool.query(
    `UPDATE scraping_jobs SET ${sets} WHERE id = $${values.length}`,
    values
  );
}

async function finishJob(jobId, status, extra = {}) {
  await updateJob(jobId, {
    status,
    completed_at: new Date(),
    ...extra,
  });
}

async function insertLead(lead) {
  await pool.query(
    `INSERT INTO scraped_leads (
      job_id, user_id, business_name, address, city, website,
      google_place_id, google_phone, google_rating, google_total_reviews, industry,
      crawl_status, crawl_error, source_url, raw_contacts,
      owner_email, owner_phone, owner_email_score, owner_phone_score,
      hr_email, hr_phone, hr_email_score, hr_phone_score,
      service_summary, summary_source
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,
      $12,$13,$14,$15::jsonb,
      $16,$17,$18,$19,
      $20,$21,$22,$23,
      $24,$25
    )`,
    [
      lead.job_id, lead.user_id, lead.business_name, lead.address, lead.city,
      lead.website, lead.google_place_id, lead.google_phone, lead.google_rating,
      lead.google_total_reviews, lead.industry,
      lead.crawl_status, lead.crawl_error, lead.source_url, lead.raw_contacts,
      lead.owner_email, lead.owner_phone, lead.owner_email_score, lead.owner_phone_score,
      lead.hr_email, lead.hr_phone, lead.hr_email_score, lead.hr_phone_score,
      lead.service_summary, lead.summary_source,
    ]
  );
}

module.exports = { runJob };
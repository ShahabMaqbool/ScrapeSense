'use strict';
/**
 * Web Crawler & Contact Extractor
 * Crawls a business website (including key contact/about/careers subpages)
 * and extracts emails, phones, page contexts, and clean text.
 */

const axios = require('axios');
const cheerio = require('cheerio');
const { URL } = require('url');
const dns = require('dns').promises;
const net = require('net');

const CRAWLER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const CONTACT_PATH_HINTS = /contact|about|career|careers|jobs|team|support|reach|get-in-touch/i;
const IGNORED_EMAIL_PATTERNS = [
  /^(noreply|no-reply|donotreply|mailer-daemon|postmaster|abuse|webmaster|privacy|legal|support@wix|sentry|example)@/i,
  /\.(png|jpg|jpeg|gif|webp|svg|css|js|woff2?|ttf|eot|map|mp4|pdf|zip)$/i,
  /@(example\.com|domain\.com|sentry\.io|wixpress\.com|schema\.org|w3\.org|wordpress\.org)$/i,
];

async function crawlWebsite(rawUrl) {
  const result = {
    emails: [],
    phones: [],
    rawText: '',
    pageContexts: [],
    error: null,
  };

  if (!rawUrl) {
    result.error = 'Missing website URL';
    return result;
  }

  let startUrl;
  try {
    startUrl = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl.trim() : `https://${rawUrl.trim()}`);
  } catch {
    result.error = 'Invalid website URL';
    return result;
  }

  const originHost = startUrl.hostname.replace(/^www\./i, '').toLowerCase();
  const visited = new Set();
  const fixedPaths = ['/contact', '/contact-us', '/about', '/about-us', '/careers'];
  const queue = [
    startUrl.href,
    ...fixedPaths.map(path => new URL(path, startUrl.origin).href),
  ];
  const emailSet = new Set();
  const phoneSet = new Set();
  const textChunks = [];

  while (queue.length > 0 && visited.size < 6) {
    const currentUrl = queue.shift();
    if (!currentUrl || visited.has(currentUrl)) continue;
    visited.add(currentUrl);

    try {
      const res = await fetchPublicPage(currentUrl);

      if (!res.data || typeof res.data !== 'string') continue;
      const $ = cheerio.load(res.data);

      // Extract mailto: and tel: links before stripping tags
      $('a[href^="mailto:"]').each((_, el) => {
        const href = String($(el).attr('href') || '');
        const clean = href.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
        if (isValidEmail(clean)) {
          emailSet.add(clean);
          const ctx = cleanWhitespace(`${$(el).parent().text()} ${$(el).text()}`).slice(0, 220);
          result.pageContexts.push({ value: clean, type: 'email', context: ctx, url: currentUrl });
        }
      });

      $('a[href^="tel:"]').each((_, el) => {
        const href = String($(el).attr('href') || '');
        const clean = cleanPhone(href.replace(/^tel:/i, '').split('?')[0]);
        if (isValidPhone(clean)) {
          phoneSet.add(clean);
          const ctx = cleanWhitespace(`${$(el).parent().text()} ${$(el).text()}`).slice(0, 220);
          result.pageContexts.push({ value: clean, type: 'phone', context: ctx, url: currentUrl });
        }
      });

      // Queue relevant internal contact/about/careers pages from homepage
      if (visited.size === 1) {
        $('a[href]').each((_, el) => {
          if (visited.size + queue.length >= 9) return;
          const rawHref = String($(el).attr('href') || '').trim();
          const linkText = String($(el).text() || '').trim();
          if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
          if (!CONTACT_PATH_HINTS.test(`${rawHref} ${linkText}`)) return;

          try {
            const resolved = new URL(rawHref, currentUrl);
            const host = resolved.hostname.replace(/^www\./i, '').toLowerCase();
            if (host === originHost && /^https?:$/.test(resolved.protocol) && !visited.has(resolved.href)) {
              if (!queue.includes(resolved.href)) queue.push(resolved.href);
            }
          } catch { /* ignore invalid link */ }
        });
      }

      stripNavigationElements($);
      $('script, style, noscript, svg, iframe').remove();
      const bodyText = cleanWhitespace($('body').text());
      if (bodyText) {
        textChunks.push(bodyText.slice(0, 2500));
      }

      // Regex emails (including simple [at] / (at) forms)
      const deobfuscated = bodyText
        .replace(/\s*\[\s*at\s*\]\s*|\s*\(\s*at\s*\)\s*/gi, '@')
        .replace(/\s*\[\s*dot\s*\]\s*|\s*\(\s*dot\s*\)\s*/gi, '.');

      const foundEmails = deobfuscated.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      for (const rawEmail of foundEmails) {
        const em = rawEmail.trim().toLowerCase();
        if (!isValidEmail(em)) continue;
        emailSet.add(em);
        const ctx = extractSnippetAround(deobfuscated, em);
        result.pageContexts.push({ value: em, type: 'email', context: ctx, url: currentUrl });
      }

      // Regex phones
      const foundPhones = bodyText.match(/(?:\+92[\s\-.]?\d{2,3}[\s\-.]?\d{6,8}|03\d{2}[\s\-.]?\d{7}|0\d{2,3}[\s\-.]?\d{6,8})/g) || [];
      for (const rawPhone of foundPhones) {
        const ph = cleanPhone(rawPhone);
        if (!isValidPhone(ph)) continue;
        phoneSet.add(ph);
        const ctx = extractSnippetAround(bodyText, rawPhone);
        result.pageContexts.push({ value: ph, type: 'phone', context: ctx, url: currentUrl });
      }
    } catch (err) {
      if (!result.error) result.error = err.message;
    }
  }

  result.emails = [...emailSet].slice(0, 10);
  result.phones = [...phoneSet].slice(0, 10);
  result.rawText = textChunks.join(' ').slice(0, 5000);
  if (result.emails.length > 0 || result.phones.length > 0 || result.rawText.length > 40) {
    result.error = null;
  }

  return result;
}

function stripNavigationElements($) {
  $('nav, header, footer, [role="navigation"], [role="menu"], [role="menubar"], .navbar, .navigation, .menu, .breadcrumb, .breadcrumbs').remove();
  $('[class], [id], [aria-label]').each((_, el) => {
    const markers = `${$(el).attr('class') || ''} ${$(el).attr('id') || ''} ${$(el).attr('aria-label') || ''}`;
    if (/(?:^|[\s_-])(nav(?:igation)?|navbar|menu|breadcrumb|header|footer)(?:$|[\s_-])/i.test(markers)) {
      $(el).remove();
    }
  });
}

async function fetchPublicPage(rawUrl) {
  let current = rawUrl;

  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    await assertPublicUrl(current);
    const res = await axios.get(current, {
      headers: CRAWLER_HEADERS,
      timeout: 3500,
      maxRedirects: 0,
      validateStatus: status => status >= 200 && status < 400,
      maxContentLength: 2 * 1024 * 1024,
      maxBodyLength: 2 * 1024 * 1024,
    });

    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      current = new URL(res.headers.location, current).href;
      continue;
    }
    return res;
  }

  throw new Error('Too many redirects');
}

async function assertPublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid website URL');
  }

  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error('Only HTTP(S) URLs are allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in website URLs are not allowed');
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  const ipType = net.isIP(hostname);
  const addresses = ipType
    ? [hostname]
    : (await dns.lookup(hostname, { all: true, verbatim: true })).map(row => row.address);

  if (addresses.length === 0 || addresses.some(isPrivateIp)) {
    throw new Error('Private or non-public network address blocked');
  }
  return parsed;
}

function isPrivateIp(address) {
  const ipType = net.isIP(address);
  if (ipType === 4) {
    const parts = address.split('.').map(Number);
    return (
      parts[0] === 10 ||
      parts[0] === 127 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      parts[0] === 0 ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
      parts[0] >= 224
    );
  }

  if (ipType === 6) {
    const normalized = address.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb') ||
      normalized.startsWith('::ffff:')
    );
  }

  return true;
}

async function searchWebPages(keyword, location, limit = 6) {
  const kw = String(keyword || '').trim();
  const loc = String(location || '').trim();
  if (!kw && !loc) return [];

  const quotedKeyword = kw ? `"${kw.replace(/"/g, '')}"` : '';
  const quotedLocation = loc ? `"${loc.replace(/"/g, '')}"` : '';
  const queryBase = [quotedKeyword, quotedLocation, 'Pakistan'].filter(Boolean).join(' ');
  const queries = [...new Set([
    `${queryBase} contact phone`,
    `${queryBase} official website contact phone`,
    `${queryBase} phone number contact`,
  ].filter(Boolean))].slice(0, 3);
  const candidatesByHost = new Map();
  const queryTerms = searchTerms(`${kw} ${loc}`);
  const ignoredTerms = new Set([
    'and', 'the', 'for', 'in', 'of', 'to', 'near', 'pakistan',
    'company', 'companies', 'business', 'businesses', 'service', 'services',
  ]);
  const matchTerms = queryTerms.filter(term => !ignoredTerms.has(term));

  const blocked = new Set([
    'duckduckgo.com', 'google.com', 'bing.com', 'yahoo.com',
    'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com',
    'x.com', 'twitter.com', 'wikipedia.org', 'tiktok.com', 'blog.youtube',
    'britannica.com', 'computerhope.com', 'tutorialspoint.com', 'simplilearn.com',
    'techspot.com', 'microsoft.com', 'github.com',
  ]);

  const tasks = queries.flatMap(query => [
    fetchBingResults(query),
    fetchDuckDuckGoResults(query),
  ]);
  const settled = await Promise.allSettled(tasks);
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const r of s.value) {
      const direct = unwrapSearchUrl(r.url);
      if (!direct) continue;

      let parsed;
      try { parsed = new URL(direct); } catch { continue; }
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase().replace(/\.$/, '');
      if (
        !host ||
        [...blocked].some(domain => host === domain || host.endsWith(`.${domain}`))
      ) continue;

      const bizName = (r.title || host).split(/\s+[-–—|•:]\s+/)[0].trim().slice(0, 100);
      const candidate = {
        business_name: bizName || host,
        title: r.title || '',
        url: `${parsed.protocol}//${parsed.hostname}`,
        host,
        snippet: r.snippet || '',
        email: extractEmail(r.snippet),
        phone: extractPhone(`${r.title} ${r.snippet}`),
      };
      const resultTerms = new Set(searchTerms(`${candidate.business_name} ${host} ${candidate.snippet}`));
      const score = matchTerms.reduce((total, term) => total + (resultTerms.has(term) ? 1 : 0), 0);
      if (matchTerms.length > 0 && score === 0) continue;

      const previous = candidatesByHost.get(host);
      if (!previous || score > previous.score) {
        candidatesByHost.set(host, { ...candidate, score });
      }
    }
  }

  return [...candidatesByHost.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit))
    .map(({ score, ...candidate }) => candidate);
}

async function fetchBingResults(query) {
  const res = await axios.get('https://www.bing.com/search', {
    params: { q: query, count: 10 },
    headers: CRAWLER_HEADERS,
    timeout: 3500,
  });
  const $ = cheerio.load(String(res.data || ''));
  const rows = [];
  $('li.b_algo, #b_results > li').each((_, el) => {
    const a = $(el).find('h2 a').first();
    const url = a.attr('href') || '';
    if (!url) return;
    rows.push({
      url,
      title: cleanWhitespace(a.text()),
      snippet: cleanWhitespace($(el).find('.b_caption p, .b_snippet, p').first().text()),
    });
  });
  return rows;
}

async function fetchDuckDuckGoResults(query) {
  const responses = await Promise.allSettled([
    axios.post(
      'https://lite.duckduckgo.com/lite/',
      new URLSearchParams({ q: query }).toString(),
      {
        headers: {
          ...CRAWLER_HEADERS,
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://lite.duckduckgo.com/',
        },
        timeout: 3500,
      }
    ),
    axios.get('https://html.duckduckgo.com/html/', {
      params: { q: query },
      headers: { ...CRAWLER_HEADERS, Referer: 'https://duckduckgo.com/' },
      timeout: 3500,
    }),
  ]);
  const rows = [];

  for (const response of responses) {
    if (response.status !== 'fulfilled') continue;
    const $ = cheerio.load(String(response.value.data || ''));
    $('a.result-link, a.result__a, a[href*="uddg="]').each((_, el) => {
      const url = $(el).attr('href') || '';
      if (!url) return;
      const row = $(el).closest('tr');
      rows.push({
        url,
        title: cleanWhitespace($(el).text()),
        snippet: cleanWhitespace(row.next('tr').find('.result-snippet, .result__snippet, td').text()),
      });
    });
  }

  return rows;
}

function unwrapSearchUrl(rawHref) {
  if (!rawHref) return '';
  try {
    const u = new URL(rawHref, 'https://www.bing.com');
    const redirect = u.searchParams.get('uddg') || u.searchParams.get('url');
    let target = redirect || u.href;
    if (!redirect && /(^|\.)bing\.com$/i.test(u.hostname)) {
      const encoded = u.searchParams.get('u') || '';
      if (encoded.startsWith('a1')) {
        try {
          target = Buffer.from(encoded.slice(2), 'base64').toString('utf8');
        } catch { /* use the original URL */ }
      }
    }
    const finalUrl = new URL(target, u.href);
    return /^https?:$/.test(finalUrl.protocol) ? finalUrl.href : '';
  } catch {
    return '';
  }
}

function extractEmail(text) {
  const match = String(text || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return match && isValidEmail(match[0]) ? match[0].toLowerCase() : '';
}

function extractPhone(text) {
  const match = String(text || '').match(/(?:\+92[\s\-.]?\d{2,3}[\s\-.]?\d{6,8}|03\d{2}[\s\-.]?\d{7}|0\d{2,3}[\s\-.]?\d{6,8})/);
  const phone = match ? cleanPhone(match[0]) : '';
  return isValidPhone(phone) ? phone : '';
}

function searchTerms(text) {
  return cleanWhitespace(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(term => term.length >= 2);
}

function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) return false;
  return !IGNORED_EMAIL_PATTERNS.some(rx => rx.test(email));
}

function cleanPhone(raw) {
  return String(raw || '').replace(/[^\d+]/g, '').trim();
}

function isValidPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 14;
}

function cleanWhitespace(str) {
  return String(str || '').replace(/\s+/g, ' ').trim();
}

function extractSnippetAround(text, needle) {
  const idx = text.toLowerCase().indexOf(String(needle).toLowerCase());
  if (idx === -1) return text.slice(0, 180);
  const start = Math.max(0, idx - 80);
  const end = Math.min(text.length, idx + needle.length + 80);
  return text.slice(start, end).trim();
}

module.exports = { crawlWebsite, searchWebPages };
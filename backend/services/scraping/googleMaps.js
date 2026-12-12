'use strict';
/**
 * Fast Business Discovery & Contact/Website Enrichment Service
 */

const axios = require('axios');
const cheerio = require('cheerio');
const { URL } = require('url');
require('dotenv').config();

const PLACES_NEW_SEARCH  = 'https://places.googleapis.com/v1/places:searchText';
const PLACES_DETAILS     = 'https://maps.googleapis.com/maps/api/place/details/json';
const PHOTON_URL         = 'https://photon.komoot.io/api/';
const OVERPASS_URL       = 'https://overpass-api.de/api/interpreter';
const API_KEY            = process.env.GOOGLE_MAPS_API_KEY;
const MAX_RESULTS        = parseInt(process.env.MAPS_MAX_RESULTS || '15', 10);

const CITY_BOUNDS = {
  islamabad:  [33.55, 72.90, 33.80, 73.20],
  rawalpindi: [33.48, 72.95, 33.72, 73.18],
  karachi:    [24.75, 66.90, 25.08, 67.25],
  lahore:     [31.35, 74.15, 31.68, 74.50],
  faisalabad: [31.30, 72.95, 31.55, 73.22],
  multan:     [30.10, 71.35, 30.30, 71.60],
  peshawar:   [33.92, 71.40, 34.10, 71.65],
};

const FAST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json,text/html;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const BLOCKED_HOSTS = new Set([
  'duckduckgo.com', 'lite.duckduckgo.com', 'google.com', 'www.google.com', 'maps.google.com',
  'bing.com', 'www.bing.com', 'yahoo.com', 'search.yahoo.com',
  'facebook.com', 'www.facebook.com', 'm.facebook.com',
  'instagram.com', 'www.instagram.com', 'linkedin.com', 'www.linkedin.com',
  'youtube.com', 'www.youtube.com', 'x.com', 'twitter.com', 'tiktok.com',
  'wikipedia.org', 'en.wikipedia.org', 'microsoft.com', 'support.microsoft.com',
  'baidu.com', 'jingyan.baidu.com', 'zhihu.com', 'csdn.net', 'reddit.com', 'www.reddit.com',
  'pinterest.com', 'daraz.pk', 'www.daraz.pk', 'zameen.com', 'www.zameen.com', 'olx.com.pk',
  'britannica.com', 'computerhope.com', 'tutorialspoint.com', 'simplilearn.com',
  'techspot.com', 'github.com',
]);

async function searchBusinesses(keyword, location) {
  const cleanKw  = normalizeKeyword(keyword);
  const cleanLoc = normalizeLocation(location);
  const query    = `${cleanKw || ''} in ${cleanLoc || ''}`.trim();

  if (API_KEY) {
    try {
      const maxResults = Number.isFinite(MAX_RESULTS) && MAX_RESULTS > 0
        ? Math.min(MAX_RESULTS, 20)
        : 15;
      const response = await axios.post(
        PLACES_NEW_SEARCH,
        { textQuery: query, maxResultCount: maxResults },
        {
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': API_KEY,
            'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.types',
          },
          timeout: 8000,
        }
      );
      const places = Array.isArray(response.data?.places) ? response.data.places : [];
      if (places.length > 0) {
        const normalized = places.map(normalizePlacesNewPlace).filter(place => place.name);
        if (normalized.length > 0) {
          return dedupeCandidates(filterSoftwareNoise(normalized, cleanKw)).slice(0, maxResults);
        }
      }
      console.warn('[GoogleMaps] Places API (New) returned no places — falling back to keyless discovery');
    } catch (err) {
      console.warn(`[GoogleMaps] Places API (New) failed — falling back to keyless discovery: ${err.message}`);
    }
  } else {
    console.warn('[GoogleMaps] GOOGLE_MAPS_API_KEY not set — running keyless discovery');
  }

  return searchKeylessBusinesses(cleanKw, cleanLoc);
}

async function searchKeylessBusinesses(keyword, location) {
  const [photonRows, osmRows, webRows] = await Promise.all([
    searchPhotonFast(keyword, location, MAX_RESULTS),
    searchOverpassUltraFast(keyword, location, MAX_RESULTS),
    searchWebFast(keyword, location, MAX_RESULTS),
  ]);
  const unique = dedupeCandidates(filterSoftwareNoise(
    [...osmRows, ...photonRows, ...webRows],
    keyword
  )).slice(0, MAX_RESULTS);
  return enrichContactsAndSitesFast(unique, location);
}

function normalizePlacesNewPlace(place) {
  const name = String(place.displayName?.text || '').trim();
  const address = String(place.formattedAddress || '').trim();
  const phone = String(place.nationalPhoneNumber || place.internationalPhoneNumber || '').trim();
  const website = normalizeUrl(place.websiteUri || '');
  const types = Array.isArray(place.types) ? place.types : [];
  const rating = Number.isFinite(place.rating) ? place.rating : null;

  return {
    name,
    address,
    phone,
    formatted_address: address,
    formatted_phone_number: phone,
    website,
    rating,
    user_ratings_total: 0,
    types,
    category: types[0] || 'establishment',
    industry: extractIndustry(types, name),
    place_id: '',
  };
}

function filterSoftwareNoise(rows, keyword) {
  const softwareSearch = isSoftwareKeyword(keyword);
  return (rows || [])
    .filter(row => !softwareSearch || hasSoftwareSignal(
      [row.name, row.business_name, row.title].filter(Boolean).join(' '),
      row.types || row.tags || {}
    ))
    .map(row => {
      const website = normalizeUrl(row.website || '');
      return website && isBlockedHost(extractHost(website))
        ? { ...row, website: '' }
        : row;
    });
}

function isSoftwareKeyword(keyword) {
  return /software|\bit\b|tech|developer|web|digital|systems/i.test(String(keyword || ''));
}

function hasSoftwareSignal(name, metadata = {}) {
  const values = Array.isArray(metadata)
    ? metadata
    : Object.entries(metadata || {})
      .filter(([key]) => !/(?:website|phone|address|contact|email|opening_hours)/i.test(key))
      .flatMap(([key, value]) => [key, value]);
  return /\bsoftware\b|\bit\b|\btech[a-z]*\b|\bdigital\b|\bweb\b|\bsystems?\b/i
    .test([name, ...values].join(' '));
}

function isBlockedHost(host) {
  const normalized = String(host || '').replace(/^www\./i, '').toLowerCase().replace(/\.$/, '');
  return [...BLOCKED_HOSTS].some(domain => normalized === domain || normalized.endsWith(`.${domain}`));
}

function extractHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function hasBusinessNameOverlap(businessName, title, rawUrl, snippet, city) {
  const generic = new Set([
    'and', 'the', 'company', 'companies', 'business', 'businesses',
    'service', 'services', 'solution', 'solutions', 'technology',
    'technologies', 'tech', 'software', 'systems', 'system', 'group',
    'global', 'international', 'com', 'net', 'org', 'pk', 'co', 'io',
    'pvt', 'ltd', 'limited', 'llc', 'inc', 'corp', 'corporation',
    'digital', 'web', 'internet', 'computer', 'development', 'developer',
    'consulting', 'consultancy', 'agency', 'media', 'online',
    'pakistan', 'lahore', 'islamabad', 'rawalpindi', 'karachi', 'faisalabad',
    'house', 'houses', 'it', 'clinic', 'clinics', 'hospital', 'hospitals',
    'medical', 'health', 'dental', 'restaurant', 'restaurants', 'pizza',
    'cafe', 'hotel', 'school', 'college', 'academy', 'university', 'gym',
    'fitness', 'store', 'shop', 'mart', 'petrol', 'pump', 'chowk',
    'exchange', 'transport', 'trading', 'center', 'centre',
  ]);
  const normalizeTokens = value => String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(token => token.endsWith('ies') && token.length > 4
      ? `${token.slice(0, -3)}y`
      : token.endsWith('s') && token.length > 4 ? token.slice(0, -1) : token);

  const nameTokens = normalizeTokens(businessName)
    .filter(token => token.length >= 3 && !generic.has(token));
  if (nameTokens.length === 0) return false;
  const titleTokens = new Set(normalizeTokens(title));
  const domainTokens = new Set(normalizeTokens(extractHost(rawUrl) || rawUrl));
  const domainMatches = nameTokens.filter(token => domainTokens.has(token));
  const compactName = nameTokens.join('');
  if (domainMatches.length > 0 || (compactName.length >= 5 && domainTokens.has(compactName))) {
    return true;
  }

  const pageTokens = new Set(normalizeTokens(`${title} ${snippet || ''}`));
  const businessNameOnPage = nameTokens.every(token => pageTokens.has(token)) ||
    (compactName.length >= 5 && pageTokens.has(compactName));
  const cityTokens = normalizeTokens(city)
    .filter(token => token.length >= 3 && !['pakistan', 'city'].includes(token));
  return businessNameOnPage &&
    cityTokens.length > 0 &&
    cityTokens.every(token => pageTokens.has(token));
}

function getQueryVariants(keyword, location) {
  const kw = String(keyword || '').trim();
  const loc = String(location || 'Pakistan').trim();
  const kwLower = kw.toLowerCase();

  const list = [kw];
  if (/software|it\b|tech|developer|agency|web/i.test(kwLower)) {
    list.push('Software House', 'IT Company', 'Technologies');
  } else if (/real estate|property/i.test(kwLower)) {
    list.push('Real Estate', 'Property Dealer', 'Builders');
  } else if (/gym|fitness/i.test(kwLower)) {
    list.push('Gym', 'Fitness Club');
  }

  return [...new Set(list)].slice(0, 3).map(v => `${v} ${loc}`.trim());
}

async function searchPhotonFast(keyword, location, limit = 15) {
  const queries = getQueryVariants(keyword, location);
  if (queries.length === 0) return [];

  const responses = await Promise.allSettled(
    queries.map(q =>
      axios.get(PHOTON_URL, {
        params: { q, limit: 10, lang: 'en' },
        headers: FAST_HEADERS,
        timeout: 2600,
      })
    )
  );

  const locLower = String(location || '').toLowerCase();
  const out = [];

  for (const res of responses) {
    if (res.status !== 'fulfilled') continue;
    const features = Array.isArray(res.value.data?.features) ? res.value.data.features : [];

    for (const f of features) {
      if (out.length >= limit) break;
      const p = f.properties || {};
      const name = String(p.name || '').trim();
      if (!name || name.length < 2 || /[^\x00-\x7F]/.test(name)) continue;
      if (isSoftwareKeyword(keyword) && !hasSoftwareSignal(name, [p.osm_key, p.osm_value, p.type])) continue;

      const country = String(p.country || '').toLowerCase();
      const city = String(p.city || p.county || p.state || location || 'Pakistan').trim();
      const hay = `${name} ${city} ${p.street || ''} ${p.district || ''} ${country}`.toLowerCase();

      if (country && !country.includes('pakistan')) continue;
      if (locLower && !hay.includes(locLower) && !country.includes('pakistan')) continue;

      const streetPart = [p.housenumber, p.street, p.district].filter(Boolean).join(', ');
      const address = streetPart ? `${streetPart}, ${city}, Pakistan` : `${city}, Pakistan`;
      const website = normalizeUrl(p.website || '');
      const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];

      out.push({
        name,
        formatted_address: address,
        city,
        formatted_phone_number: String(p.phone || '').trim(),
        website,
        latitude: Number.isFinite(coords[1]) ? coords[1] : null,
        longitude: Number.isFinite(coords[0]) ? coords[0] : null,
        place_id: `ph_${p.osm_type || 'n'}_${p.osm_id || slugId(name + city)}`,
        rating: null,
        user_ratings_total: 0,
        types: [p.osm_value || p.osm_key || 'establishment'],
        industry: keyword || 'Business',
      });
    }
  }

  return out;
}

async function searchOverpassUltraFast(keyword, location, limit = 15) {
  const locLower = String(location || '').toLowerCase();
  const matchedCity = Object.keys(CITY_BOUNDS).find(c => locLower.includes(c));
  const bbox = matchedCity ? CITY_BOUNDS[matchedCity].join(',') : '23.50,60.80,37.20,77.80';

  const kwLower = String(keyword || '').toLowerCase();
  const isGym = /gym|fitness|workout|health club/i.test(kwLower);
  const isSoftware = isSoftwareKeyword(kwLower);
  const isRealEstate = /real estate|property|estate|housing|realtor|builder/i.test(kwLower);

  const filters = [];
  if (isGym) {
    filters.push(`nwr["leisure"="fitness_centre"](${bbox});`);
  } else if (isSoftware) {
    filters.push(`nwr["office"~"it|company|software",i](${bbox});`);
    filters.push(`nwr["name"~"software|technologies|solutions|systems|tech",i](${bbox});`);
  } else if (isRealEstate) {
    filters.push(`nwr["office"~"estate_agent|real_estate|property",i](${bbox});`);
    filters.push(`nwr["name"~"estate|property|builders|associates",i](${bbox});`);
  } else {
    const baseKw = kwLower
      .replace(/\b(houses?|companies?|company|center|centre|in|lahore|islamabad|rawalpindi|karachi|faisalabad)\b/gi, '')
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (baseKw.length >= 3) {
      filters.push(`nwr["name"~"${baseKw}",i](${bbox});`);
    }
  }

  if (filters.length === 0) return [];

  const primaryQl = `[out:json][timeout:3];(${filters.join('')});out center 20;`;
  const fallbackFilters = [
    `nwr["amenity"](${bbox});`,
    `nwr["shop"](${bbox});`,
  ];
  const fallbackQl = `[out:json][timeout:3];(${fallbackFilters.join('')});out center 20;`;

  async function runOverpass(query) {
    const res = await axios.post(OVERPASS_URL, `data=${encodeURIComponent(query)}`, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': FAST_HEADERS['User-Agent'],
      },
      timeout: 3000,
    });
    return Array.isArray(res.data?.elements) ? res.data.elements : [];
  }

  try {
    let elements = await runOverpass(primaryQl);
    if (elements.length === 0) elements = await runOverpass(fallbackQl);
    const out = [];

    for (const el of elements) {
      if (out.length >= limit) break;
      const tags = el.tags || {};
      const name = String(tags.name || tags['name:en'] || '').trim();
      if (!name || /[^\x00-\x7F]/.test(name)) continue;
      if (isSoftware && !hasSoftwareSignal(name, tags)) continue;

      const cityName = tags['addr:city'] || (matchedCity ? capitalize(matchedCity) : (location || 'Pakistan'));
      const street = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb']].filter(Boolean).join(', ');
      const address = street ? `${street}, ${cityName}, Pakistan` : `${cityName}, Pakistan`;
      const phone = tags.phone || tags['contact:phone'] || tags['contact:mobile'] || '';
      const website = normalizeUrl(tags.website || tags['contact:website'] || '');
      const latitude = Number(el.lat ?? el.center?.lat);
      const longitude = Number(el.lon ?? el.center?.lon);

      out.push({
        name,
        formatted_address: address,
        city: cityName,
        formatted_phone_number: phone,
        website,
        latitude: Number.isFinite(latitude) ? latitude : null,
        longitude: Number.isFinite(longitude) ? longitude : null,
        place_id: `osm_${el.type}_${el.id}`,
        rating: null,
        user_ratings_total: 0,
        types: isGym ? ['gym'] : ['establishment'],
        industry: keyword || 'Business',
      });
    }

    return out;
  } catch {
    return [];
  }
}

async function searchWebFast(keyword, location, limit = 10) {
  const kw = String(keyword || '').trim();
  const loc = String(location || 'Pakistan').trim();
  const query = `${kw} ${loc} Pakistan`.trim();
  if (!query) return [];

  const settled = await Promise.allSettled([
    fetchBingFast(query),
    fetchDdgFast(query),
  ]);

  const candidates = [];
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const r of s.value) {
      if (candidates.length >= limit) break;
      const resolved = resolveDirectUrl(r.url);
      if (!resolved) continue;

      let parsed;
      try { parsed = new URL(resolved); } catch { continue; }
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      if (!host || isBlockedHost(host)) continue;

      const text = `${r.title} ${r.snippet} ${host}`;
      if (/[^\x00-\x7F]/.test(text)) continue;
      if (/windows 11|microsoft support|baidu|zhihu|wikipedia|login|sign in/i.test(text)) continue;
      if (isSoftwareKeyword(kw) && !hasSoftwareSignal(r.title, r.snippet)) continue;

      candidates.push({
        name: deriveBusinessName(r.title, host),
        title: r.title || '',
        formatted_address: `${loc}, Pakistan`,
        city: loc,
        formatted_phone_number: extractPhoneFromText(r.snippet),
        website: `${parsed.protocol}//${parsed.hostname}`,
        place_id: `web_${slugId(host)}`,
        rating: null,
        user_ratings_total: 0,
        types: ['establishment'],
        industry: kw || 'Business',
        snippet: r.snippet || '',
      });
    }
  }

  return candidates;
}

async function enrichContactsAndSitesFast(businesses, defaultLocation) {
  return Promise.all(
    businesses.map(async biz => {
      const initialWebsite = isBlockedHost(extractHost(biz.website)) ? '' : biz.website;
      if (initialWebsite && biz.formatted_phone_number) {
        return { ...biz, website: initialWebsite };
      }

      const q = `"${biz.name}" ${biz.city || defaultLocation || 'Pakistan'} phone email website`.trim();
      const settled = await Promise.allSettled([
        fetchDdgFast(q),
        fetchBingFast(q),
      ]);

      let foundSite = initialWebsite || '';
      let foundPhone = biz.formatted_phone_number || '';
      let foundEmail = biz.email || '';
      let foundSnippet = biz.snippet || '';

      for (const s of settled) {
        if (s.status !== 'fulfilled') continue;
        for (const r of s.value) {
          const hay = `${r.title} ${r.snippet} ${r.url}`.toLowerCase();
          if (/[^\x00-\x7F]/.test(hay)) continue;
          const resolved = resolveDirectUrl(r.url);
          if (!resolved) continue;
          const resultHost = extractHost(resolved);
          if (!resultHost || isBlockedHost(resultHost)) continue;
          if (!hasBusinessNameOverlap(biz.name, r.title, resultHost, r.snippet, biz.city)) continue;

          if (!foundPhone) foundPhone = extractPhoneFromText(`${r.title} ${r.snippet}`);
          if (!foundEmail) foundEmail = extractEmailFromText(`${r.title} ${r.snippet}`);
          if (!foundSnippet && r.snippet) foundSnippet = r.snippet;

          if (!foundSite) {
            const u = new URL(resolved);
            foundSite = `${u.protocol}//${u.hostname}`;
          }
        }
      }

      return {
        ...biz,
        website: foundSite,
        formatted_phone_number: foundPhone,
        email: foundEmail,
        snippet: foundSnippet,
      };
    })
  );
}

async function fetchBingFast(query) {
  const res = await axios.get('https://www.bing.com/search', {
    params: { q: query, count: 8 },
    headers: FAST_HEADERS,
    timeout: 2400,
  });
  const $ = cheerio.load(String(res.data || ''));
  const out = [];
  $('li.b_algo').each((_, el) => {
    const a = $(el).find('h2 a').first();
    out.push({
      url: a.attr('href') || '',
      title: cleanText(a.text()),
      snippet: cleanText($(el).find('.b_caption p').text()),
    });
  });
  return out;
}

async function fetchDdgFast(query) {
  const res = await axios.post(
    'https://lite.duckduckgo.com/lite/',
    new URLSearchParams({ q: query }).toString(),
    {
      headers: {
        ...FAST_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 2400,
    }
  );
  const $ = cheerio.load(String(res.data || ''));
  const out = [];
  $('a.result-link').each((_, el) => {
    out.push({
      url: $(el).attr('href') || '',
      title: cleanText($(el).text()),
      snippet: cleanText($(el).closest('tr').next('tr').find('.result-snippet').text()),
    });
  });
  return out;
}

function resolveDirectUrl(rawHref) {
  if (!rawHref) return '';
  try {
    const u = new URL(rawHref);
    const uddg = u.searchParams.get('uddg');
    const target = uddg ? decodeURIComponent(uddg) : u.href;
    const finalUrl = new URL(target);
    if (!/^https?:$/.test(finalUrl.protocol)) return '';
    return finalUrl.href;
  } catch {
    return '';
  }
}

function extractPhoneFromText(text) {
  const m = String(text || '').match(/(?:\+92[\s\-.]?\d{2,3}[\s\-.]?\d{6,8}|03\d{2}[\s\-.]?\d{7}|0\d{2,3}[\s\-.]?\d{6,8})/);
  return m ? m[0].trim() : '';
}

function extractEmailFromText(text) {
  const m = String(text || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (!m) return '';
  const email = m[0].toLowerCase();
  if (/example\.com|domain\.com|sentry\.io|wixpress\.com/i.test(email)) return '';
  return email;
}

function normalizeNameKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(motors|dealers|builders|associates|properties|solutions|technologies|systems|companies|houses|services)\b/g, s => s.slice(0, -1))
    .replace(/\b(pvt|ltd|limited|llc|inc|group|the)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dedupeCandidates(rows) {
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const normName = normalizeNameKey(r.name);
    let host = '';
    try {
      host = r.website ? new URL(normalizeUrl(r.website)).hostname.replace(/^www\./i, '').toLowerCase() : '';
    } catch { /* ignore */ }
    const key = `${normName}|${host}`;
    if (!normName || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function slugId(input) {
  return Buffer.from(String(input || '')).toString('base64url').slice(0, 14);
}

async function getPlaceDetails(placeId) {
  if (!API_KEY || !placeId || /^(ph_|osm_|web_)/.test(String(placeId))) {
    return {};
  }

  try {
    const response = await axios.get(PLACES_DETAILS, {
      params: {
        place_id: placeId,
        fields: 'name,formatted_address,formatted_phone_number,website,rating,user_ratings_total,types',
        key: API_KEY,
      },
      timeout: 6000,
    });

    if (response.data.status === 'OK') {
      return response.data.result || {};
    }
    return {};
  } catch {
    return {};
  }
}

async function normalizeBusiness(place) {
  let details = {};

  if (
    API_KEY &&
    place.place_id &&
    !/^(ph_|osm_|web_)/.test(String(place.place_id)) &&
    (!place.website || !place.formatted_phone_number)
  ) {
    details = await getPlaceDetails(place.place_id);
    if (Object.keys(details).length > 0) {
      await sleep(150);
    }
  }

  const merged = { ...place, ...details };
  const address = merged.formatted_address || merged.vicinity || '';

  return {
    business_name:        merged.name || '',
    address,
    city:                 merged.city || extractCity(address),
    website:              normalizeUrl(merged.website || details.website || ''),
    google_place_id:      merged.place_id || '',
    google_phone:         merged.formatted_phone_number || details.formatted_phone_number || '',
    google_rating:        merged.rating || null,
    google_total_reviews: merged.user_ratings_total || 0,
    industry:             merged.industry || extractIndustry(merged.types || [], merged.name || ''),
    email:                merged.email || '',
    snippet:              merged.snippet || '',
    latitude:             merged.latitude ?? null,
    longitude:            merged.longitude ?? null,
  };
}

function normalizeKeyword(kw) {
  return String(kw || '')
    .trim()
    .replace(/\bsoftwatre\b/i, 'Software')
    .replace(/\bsofware\b/i, 'Software')
    .replace(/\bhouses\b/i, 'House');
}

function normalizeLocation(loc) {
  return String(loc || '').trim().replace(/\bfaislabad\b/i, 'Faisalabad');
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function deriveBusinessName(title, host) {
  if (!title) return host;
  const split = title.split(/\s+[-–—|•:]\s+/)[0].trim();
  return split.length >= 2 && split.length <= 120 ? split : host;
}

function cleanText(t) {
  return String(t || '').replace(/\s+/g, ' ').trim();
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function normalizeUrl(url) {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function extractCity(address) {
  if (!address) return '';
  const parts = address.split(',').map(s => s.trim());
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

function extractIndustry(types = [], name = '') {
  const map = {
    establishment:      'Business',
    point_of_interest:  'Business',
    health:             'Healthcare',
    hospital:           'Healthcare',
    doctor:             'Healthcare',
    school:             'Education',
    university:         'Education',
    store:              'Retail',
    food:               'Food & Beverage',
    restaurant:         'Food & Beverage',
    lodging:            'Hospitality',
    finance:            'Finance',
    bank:               'Finance',
    lawyer:             'Legal',
    real_estate_agency: 'Real Estate',
    travel_agency:      'Travel',
    gym:                'Fitness',
    beauty_salon:       'Beauty',
    car_dealer:         'Automotive',
    electronics_store:  'Electronics',
  };
  for (const t of types) {
    if (map[t]) return map[t];
  }
  if (/real estate|property|estate|realtor/i.test(name)) return 'Real Estate';
  return 'Business';
}

module.exports = { searchBusinesses, normalizeBusiness, getPlaceDetails };
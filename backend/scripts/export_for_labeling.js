/**
 * export_for_labeling.js
 * ======================
 * Crawls a list of real websites with YOUR crawler and writes one CSV row per contact,
 * in the exact column layout the model trains on. You then fill the `label` column.
 *
 *   node scripts/export_for_labeling.js websites.txt ../python/data/unlabeled_contacts.csv
 *
 * websites.txt : one URL or domain per line (lines starting with # are ignored)
 * label values : owner | hr | other        (nothing else!)
 *
 * Labeling tips
 *   - Label the contact's ROLE as the website presents it, not what you guess.
 *   - Open the CSV in Excel via  Data > From Text/CSV  and set phone columns to TEXT,
 *     otherwise Excel deletes leading zeros (0300... becomes 300...).
 *   - Build the golden TEST file from DIFFERENT websites than the train file, and label it by hand.
 */
const fs = require('fs');
const path = require('path');

// Crawl more pages per site when collecting data (contact + careers + team + about).
process.env.MAX_PAGES_PER_SITE = process.env.MAX_PAGES_PER_SITE || '6';
const { crawlWebsite, isSafeUrl } = require('../services/scraping/webCrawler');

const HEADER = ['domain', 'contact_type', 'contact_value', 'surrounding_text',
                'nearest_heading', 'source_url', 'label'];

/** Free text from websites is untrusted: neutralise spreadsheet formulas (=, +, -, @). */
function safeCell(value) {
  let text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Contact values are regex-validated (email / digits), so no formula risk; just tidy Pakistani numbers. */
function contactCell(value, type) {
  let v = String(value).trim();
  if (type === 'phone') {
    const compact = v.replace(/[\s\-().]/g, '');
    if (/^\+92\d{9,10}$/.test(compact)) v = '0' + compact.slice(3);   // +92300... -> 0300...
  }
  return `"${v.replace(/"/g, '""')}"`;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const [listFile, outFile = 'unlabeled_contacts.csv'] = process.argv.slice(2);
  if (!listFile) {
    console.error('Usage: node scripts/export_for_labeling.js websites.txt [out.csv]');
    process.exit(1);
  }

  const sites = fs.readFileSync(listFile, 'utf8').split(/\r?\n/)
    .map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  console.log(`Crawling ${sites.length} site(s) ...\n`);

  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  const lines = [HEADER.join(',')];
  let total = 0;

  for (let i = 0; i < sites.length; i++) {
    const site = /^https?:\/\//i.test(sites[i]) ? sites[i] : `https://${sites[i]}`;
    process.stdout.write(`[${i + 1}/${sites.length}] ${site} ... `);

    if (!isSafeUrl(site)) { console.log('skipped (not a public http/https address)'); continue; }
    const domain = new URL(site).hostname.replace(/^www\./, '').toLowerCase();

    try {
      const res = await crawlWebsite(site);
      if (res.error && res.pageContexts.length === 0) { console.log(`failed: ${res.error}`); continue; }

      for (const c of res.pageContexts) {
        lines.push([
          safeCell(domain), safeCell(c.type), contactCell(c.value, c.type),
          safeCell(c.block_text), safeCell(c.nearest_heading), safeCell(c.url), '""',
        ].join(','));
      }
      total += res.pageContexts.length;
      console.log(`${res.pageContexts.length} contacts from ${res.pagesVisited.length} page(s)`);
    } catch (err) {
      console.log(`failed: ${err.message}`);
    }
    await sleep(1500);
  }

  fs.writeFileSync(outFile, '\ufeff' + lines.join('\n') + '\n', 'utf8');   // BOM so Excel reads UTF-8
  console.log(`\nDone: ${total} rows written to ${outFile}`);
  console.log('Next: fill the "label" column with owner / hr / other.');
}

main().catch(err => { console.error(err); process.exit(1); });

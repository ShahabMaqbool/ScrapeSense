const puppeteer = require('puppeteer');

async function scrapeBusinessData(keyword, location) {
    const browser = await puppeteer.launch({ headless: true });
    const page = await browser.newPage();

    try {
        const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(keyword)}+in+${encodeURIComponent(location)}`;
        await page.goto(searchUrl, { waitUntil: 'networkidle2' });

        // DOM elements se data extract karne ka logic (Brackets properly closed hain)
        const leads = await page.evaluate(() => {
            const results = [];
            const items = document.querySelectorAll('.Nv2PK'); 
            
            items.forEach(item => {
                const name = item.querySelector('.qBF1Pd')?.innerText || 'N/A';
                const phone = item.querySelector('.UsdlK')?.innerText || 'N/A';
                results.push({ name, phone });
            });

            return results;
        });

        await browser.close();
        return leads;
    } catch (error) {
        console.error('Scraping error:', error);
        await browser.close();
        return [];
    }
}

module.exports = { scrapeBusinessData };
const puppeteer = require('puppeteer');
require('dotenv').config();

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const LAMBDA_ALIGNED_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const LOGIN_HEADLESS = String(process.env.LOGIN_HEADLESS || 'true').toLowerCase() === 'true';
const POST_LOGIN_SESSION_WAIT_MS = 60000;

async function waitForFirstSelector(page, selectors, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    let lastError = null;

    while (Date.now() < deadline) {
        for (const selector of selectors) {
            try {
                if (selector.startsWith('text/')) {
                    const buttonText = selector.substring(5);
                    const found = await page.evaluate((txt) => {
                        const btn = Array.from(document.querySelectorAll('button, input, a'))
                            .find(el => (el.innerText || el.value || '').trim() === txt);
                        return !!btn;
                    }, buttonText);
                    if (found) {
                        return selector;
                    }
                } else {
                    await page.waitForSelector(selector, { timeout: 1000 });
                    return selector;
                }
            } catch (err) {
                lastError = err;
            }
        }
        await delay(500);
    }

    throw lastError || new Error(`Selectors not found: ${selectors.join(', ')}`);
}

async function waitForLiAtCookie(page, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const cookies = await page.cookies('https://www.linkedin.com');
            const liAt = cookies.find((cookie) => cookie.name === 'li_at' && cookie.value);
            if (liAt) {
                return liAt;
            }
        } catch (_) {
            /* navigation in progress */
        }
        await delay(2000);
    }
    return null;
}

function normalizeLinkedinCsrf(jsessionRaw) {
    if (jsessionRaw == null || jsessionRaw === '') return '';
    let value = String(jsessionRaw).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
    }
    return value;
}

const COOKIE_HEADER_PREFERRED_KEYS = ['lang', 'li_rm', 'bcookie', 'bscookie', 'lidc', 'rtc', 'fid', 'li_at', 'JSESSIONID'];

function cookiePairValueForHeader(name, rawValue) {
    const stringValue = rawValue === undefined || rawValue === null ? '' : String(rawValue);
    if (name === 'JSESSIONID') {
        return `"${normalizeLinkedinCsrf(stringValue)}"`;
    }
    if (name === 'bcookie' || name === 'bscookie') {
        const body = stringValue.trim().replace(/^"|"$/g, '');
        return `"${body.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    if (/[\s;]/.test(stringValue) || stringValue.includes('"')) {
        return `"${stringValue.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    return stringValue;
}

function buildLinkedinCookieHeaderString(cookieMap) {
    const used = new Set();
    const parts = [];
    for (const key of COOKIE_HEADER_PREFERRED_KEYS) {
        const value = cookieMap[key];
        if (value !== undefined && value !== null && value !== '') {
            parts.push(`${key}=${cookiePairValueForHeader(key, value)}`);
            used.add(key);
        }
    }
    const rest = Object.keys(cookieMap).filter((key) => !used.has(key) && cookieMap[key] != null && cookieMap[key] !== '').sort();
    for (const key of rest) {
        parts.push(`${key}=${cookiePairValueForHeader(key, cookieMap[key])}`);
    }
    return parts.join('; ');
}

async function collectLinkedinCookieMapFromBrowser(page) {
    const cookieMap = {};
    try {
        const cdp = await page.target().createCDPSession();
        await cdp.send('Network.enable');
        const { cookies } = await cdp.send('Network.getAllCookies');
        for (const cookie of cookies) {
            const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
            if (!domain.endsWith('linkedin.com')) continue;
            if (cookie.name && cookie.value != null) {
                cookieMap[cookie.name] = cookie.value;
            }
        }
    } catch (err) {
        console.warn('[LoginManager] CDP cookie collection failed:', err.message);
    }
    try {
        const pageCookies = await page.cookies('https://www.linkedin.com');
        for (const cookie of pageCookies) {
            const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
            if (!domain.endsWith('linkedin.com')) continue;
            if (cookie.name && cookie.value != null) {
                cookieMap[cookie.name] = cookie.value;
            }
        }
    } catch (err) {
        console.warn('[LoginManager] page.cookies collection failed:', err.message);
    }
    return cookieMap;
}

async function loginAndExtractCookies(email, password) {
    let attempt = 0;
    const maxAttempts = 3;
    let lastError = null;

    while (attempt < maxAttempts) {
        attempt++;
        console.log(`[LoginManager] Login attempt ${attempt}/${maxAttempts} for ${email}`);
        
        const browser = await puppeteer.launch({
            headless: LOGIN_HEADLESS,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        });

        try {
            const page = await browser.newPage();
            await page.setUserAgent(LAMBDA_ALIGNED_UA);
            await page.goto('https://www.linkedin.com/login', {
                waitUntil: 'domcontentloaded',
                timeout: 60000
            });

            await waitForFirstSelector(page, ['#username', 'input[name="session_key"]', '#session_key', 'input[type="email"]'], 30000);
            await waitForFirstSelector(page, ['#password', 'input[name="session_password"]', '#session_password', 'input[type="password"]'], 15000);
            await waitForFirstSelector(page, ['button[type="submit"]', '[data-litms-control-urn="login-submit"]', 'text/Sign in', 'button.btn__primary--large', 'button[aria-label="Sign in"]', 'input[type="submit"]'], 15000);

            // Focus and type Email into the visible input
            await page.evaluate(() => {
                const el = Array.from(document.querySelectorAll('input[type="email"], #username'))
                    .find(x => x.getBoundingClientRect().width > 0);
                if (el) {
                    el.focus();
                    el.value = '';
                }
            });
            await page.keyboard.type(email, { delay: 80 });

            // Focus and type Password into the visible input
            await page.evaluate(() => {
                const el = Array.from(document.querySelectorAll('input[type="password"], #password'))
                    .find(x => x.getBoundingClientRect().width > 0);
                if (el) {
                    el.focus();
                    el.value = '';
                }
            });
            await page.keyboard.type(password, { delay: 80 });
            await delay(500);

            // Click the visible submit button
            await page.evaluate(() => {
                const btn = Array.from(document.querySelectorAll('button, input[type="submit"], a'))
                    .find(el => {
                        const text = (el.innerText || el.value || '').trim();
                        const isVisible = el.getBoundingClientRect().width > 0;
                        return (text === 'Sign in' || el.type === 'submit' || el.getAttribute('data-litms-control-urn') === 'login-submit') && isVisible;
                    });
                if (btn) {
                    btn.click();
                } else {
                    const fallback = document.querySelector('button[type="submit"], [data-litms-control-urn="login-submit"]');
                    if (fallback) fallback.click();
                }
            });
            console.log(`[LoginManager] Submit clicked for ${email}`);
            console.log(`[LoginManager] Waiting for li_at session cookie (max ${POST_LOGIN_SESSION_WAIT_MS / 1000}s)...`);

            const liAtCookie = await waitForLiAtCookie(page, POST_LOGIN_SESSION_WAIT_MS);
            const finalUrl = page.url();
            console.log(`[LoginManager] Post-login URL for ${email}: ${finalUrl}`);

            if (!liAtCookie) {
                const bodyText = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 8000) : '');
                if (/security verification|unusual activity|verify you.{0,20}human/i.test(bodyText)) {
                    throw new Error(`Login blocked (security verification). URL: ${finalUrl}`);
                }
                if (/checkpoint|challenge/.test(finalUrl)) {
                    throw new Error(`Login checkpoint or 2FA required. URL: ${finalUrl}`);
                }
                throw new Error(`li_at cookie not found after login. URL: ${finalUrl}`);
            }

            const cookieMap = await collectLinkedinCookieMapFromBrowser(page);
            if (!cookieMap.li_at) throw new Error(`li_at missing in harvested cookie map.`);
            if (!cookieMap.JSESSIONID) throw new Error(`JSESSIONID missing in harvested cookie map.`);

            await browser.close();
            return {
                linkedin_cookie: buildLinkedinCookieHeaderString(cookieMap),
                linkedin_csrf_token: normalizeLinkedinCsrf(cookieMap.JSESSIONID),
                li_at: cookieMap.li_at
            };
        } catch (err) {
            lastError = err;
            console.error(`[LoginManager] Cookie fetch attempt ${attempt} failed for ${email}: ${err.message}`);
            await browser.close();
            if (attempt < maxAttempts) await delay(3000);
        }
    }

    throw lastError || new Error(`All cookie attempts failed for ${email}`);
}

module.exports = {
    loginAndExtractCookies
};

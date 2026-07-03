const axios = require('axios');
const { getDB } = require('./db');
const {
    MANAGED_ACCOUNT_EMAILS,
    PRIMARY_COOKIE_SLOTS,
    RESERVE_COOKIE_SLOTS,
    normalizeEmail
} = require('./accountConfig');
require('dotenv').config();

const LINKEDIN_PROBE_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const DEFAULT_LINKEDIN_PROBE_URL = 'https://www.linkedin.com/voyager/api/me';
const LINKEDIN_PROBE_TIMEOUT_MS = 25000;

async function probeLinkedInSession(linkedin_cookie, linkedin_csrf_token) {
    const url = DEFAULT_LINKEDIN_PROBE_URL;
    const timeout = LINKEDIN_PROBE_TIMEOUT_MS;

    const response = await axios.get(url, {
        headers: {
            accept: 'application/vnd.linkedin.normalized+json+2.1',
            'accept-language': 'en-US,en;q=0.9',
            'x-restli-protocol-version': '2.0.0',
            'x-li-lang': 'en_US',
            'csrf-token': linkedin_csrf_token,
            cookie: linkedin_cookie,
            referer: 'https://www.linkedin.com/feed/',
            'sec-fetch-dest': 'empty',
            'sec-fetch-mode': 'cors',
            'sec-fetch-site': 'same-origin',
            'user-agent': LINKEDIN_PROBE_UA
        },
        timeout,
        maxRedirects: 0,
        validateStatus: () => true,
        proxy: false
    });

    const status = response.status;
    const location = (response.headers && response.headers.location) || '';
    const raw =
        typeof response.data === 'string'
            ? response.data
            : JSON.stringify(response.data || {});
    const blob = `${location} ${raw}`.toLowerCase();

    if (status >= 300 && status < 400) {
        const bad = /login|checkpoint|challenge|authwall|uas\//.test(blob);
        return {
            ok: !bad,
            status,
            snippet: `redirect ${status} -> ${String(location).slice(0, 200)}`
        };
    }

    if (status === 401 || status === 403 || status === 999) {
        return { ok: false, status, snippet: raw.slice(0, 400) };
    }

    if (/login|checkpoint|authwall|csrf|session/.test(blob) && status !== 200) {
        return { ok: false, status, snippet: raw.slice(0, 400) };
    }

    if (status === 200) {
        const guestish = /guest|auth_wall|not\-authed|please sign in/i.test(raw);
        return {
            ok: !guestish,
            status,
            snippet: guestish ? raw.slice(0, 400) : 'ok'
        };
    }

    return { ok: false, status, snippet: raw.slice(0, 400) };
}

class CookieManager {
    constructor() {
        this.workingCookies = [];
        this.primaryPool = [];
        this.reservePool = [];
    }

    async testCookie(cookieRow) {
        const linkedin_cookie = cookieRow.linkedin_cookie;
        const linkedin_csrf_token = cookieRow.linkedin_csrf_token;
        const label = cookieRow.config_name || 'unknown';

        if (!linkedin_cookie || !linkedin_csrf_token) {
            console.log(`[CookieManager] ${label}: missing linkedin_cookie / linkedin_csrf_token`);
            return false;
        }

        try {
            const probe = await probeLinkedInSession(linkedin_cookie, linkedin_csrf_token);
            if (probe.ok) {
                return true;
            }
            console.log(
                `[CookieManager] ${label}: LinkedIn probe failed HTTP ${probe.status} - ${probe.snippet || ''}`.trim()
            );
            return false;
        } catch (err) {
            console.log(`[CookieManager] ${label}: probe error - ${err.message}`);
            return false;
        }
    }

    rebuildPools(validCookies) {
        this.workingCookies = validCookies;

        const shuffled = [...validCookies].sort(() => Math.random() - 0.5);
        this.primaryPool = shuffled.slice(0, Math.min(PRIMARY_COOKIE_SLOTS, shuffled.length));
        const remaining = shuffled.slice(this.primaryPool.length);
        this.reservePool = remaining.slice(
            0,
            Math.min(RESERVE_COOKIE_SLOTS, Math.max(0, shuffled.length - this.primaryPool.length))
        );
    }

    async testAllCookies() {
        console.log('[CookieManager] Probing all managed cookieconfigs against LinkedIn...');
        try {
            const db = getDB();
            const cookies = await db
                .collection('cookieconfigs')
                .find({
                    config_name: { $in: MANAGED_ACCOUNT_EMAILS }
                })
                .toArray();

            const validCookies = [];

            for (const cookie of cookies) {
                const isWorking = await this.testCookie(cookie);
                if (isWorking) {
                    console.log(`[CookieManager] Cookie ${cookie.config_name} is WORKING`);
                    validCookies.push(cookie);
                    await db.collection('cookieconfigs').updateOne(
                        { config_name: cookie.config_name },
                        {
                            $set: {
                                is_active: true,
                                needs_browser_refresh: false,
                                updated_at: new Date()
                            }
                        }
                    );
                } else {
                    console.log(`[CookieManager] Cookie ${cookie.config_name} is DEAD/FAILED`);
                    await db.collection('cookieconfigs').updateOne(
                        { config_name: cookie.config_name },
                        {
                            $set: {
                                is_active: false,
                                needs_browser_refresh: true,
                                updated_at: new Date()
                            }
                        }
                    );
                }
            }

            this.rebuildPools(validCookies);
            console.log(
                `[CookieManager] Probe done. ${validCookies.length} valid - primary: ${this.primaryPool.length}, reserve: ${this.reservePool.length}.`
            );
            return this.workingCookies.length;
        } catch (err) {
            console.error('[CookieManager] Probe failed:', err.message);
            return 0;
        }
    }

    _configFromRow(selected) {
        if (!selected) return null;
        return {
            config_name: selected.config_name,
            linkedin_cookie: selected.linkedin_cookie,
            linkedin_csrf_token: selected.linkedin_csrf_token
        };
    }

    getPrimaryCookieConfig() {
        if (this.primaryPool.length === 0) return null;
        const index = Math.floor(Math.random() * this.primaryPool.length);
        return this._configFromRow(this.primaryPool[index]);
    }

    getReserveCookieConfig() {
        if (this.reservePool.length === 0) return null;
        const index = Math.floor(Math.random() * this.reservePool.length);
        return this._configFromRow(this.reservePool[index]);
    }

    getWorkingCookieConfig() {
        return this.getPrimaryCookieConfig() || this.getReserveCookieConfig();
    }

    getDispatchCookieConfigs() {
        const out = [];
        const seen = new Set();
        for (const row of [...this.primaryPool, ...this.reservePool]) {
            const config = this._configFromRow(row);
            if (!config) continue;
            const key = `${config.config_name}|${config.linkedin_csrf_token}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(config);
        }
        return out;
    }

    _removeFromPools(normalizedConfigName) {
        const keep = (row) => normalizeEmail(row && row.config_name) !== normalizedConfigName;
        this.workingCookies = this.workingCookies.filter(keep);
        this.primaryPool = this.primaryPool.filter(keep);
        this.reservePool = this.reservePool.filter(keep);

        while (this.primaryPool.length < PRIMARY_COOKIE_SLOTS && this.reservePool.length > 0) {
            this.primaryPool.push(this.reservePool.shift());
        }
    }

    async markCookieNeedsRefresh(configName) {
        const normalizedConfigName = normalizeEmail(configName);
        if (!normalizedConfigName) return;

        this._removeFromPools(normalizedConfigName);

        try {
            const db = getDB();
            await db.collection('cookieconfigs').updateOne(
                { config_name: normalizedConfigName },
                {
                    $set: {
                        is_active: false,
                        needs_browser_refresh: true,
                        updated_at: new Date()
                    }
                }
            );
        } catch (err) {
            console.error('[CookieManager] Failed to flag cookie for refresh:', err.message);
        }
    }

    static isAuthLikeLambdaFailure(status, rw) {
        const body = `${(rw && rw.error_message) || ''} ${(rw && rw.error) || ''}`.toLowerCase();
        if (status === 401 || status === 403) return true;
        if (
            status === 422 &&
            /\b(cookie|csrf|session|auth|redirect|checkpoint|challenge|login|expired)\b/i.test(body)
        ) {
            return true;
        }
        return false;
    }
}

module.exports = new CookieManager();

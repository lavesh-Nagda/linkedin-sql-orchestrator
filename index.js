require('dotenv').config();
const { getPool } = require('./db');
const { loginAndExtractCookies } = require('./loginManager');
const { sendNotification } = require('./notifier');

// Helper to map email to env var password name
function getPasswordForEmail(email) {
    if (email === 'lavesh@uplers.in') return process.env.LAVESH_UPLERS_IN_PASS;
    if (email === 'laveshmfins@gmail.com') return process.env.LAVESHM_FINS_PASS;
    if (email === 'laveshnagdaaa@gmail.com') return process.env.LAVESH_NAGDAAA_PASS;
    if (email === 'laveshuplers@gmail.com') return process.env.LAVESH_UPLERS_GMAIL_PASS;
    return null;
}

async function processInvalidCookies() {
    console.log('[Orchestrator] Checking for invalid cookies in SQL...');
    
    let pool;
    try {
        pool = await getPool();
    } catch (dbErr) {
        console.error('[Orchestrator] Failed to connect to MySQL:', dbErr.message);
        return;
    }

    try {
        // Find active accounts where the cookie is currently marked invalid
        const [rows] = await pool.query(
            'SELECT config_name FROM linkedin_account_configs WHERE is_active = 1 AND is_valid = 0'
        );

        if (rows.length === 0) {
            console.log('[Orchestrator] No invalid active cookies found. All good!');
            return;
        }

        console.log(`[Orchestrator] Found ${rows.length} invalid cookie(s) needing refresh.`);

        for (const row of rows) {
            const email = row.config_name;
            const password = getPasswordForEmail(email);

            if (!password || password === 'your_password_here') {
                console.error(`[Orchestrator] Missing password in .env for ${email}! Skipping.`);
                continue;
            }

            console.log(`[Orchestrator] Initiating refresh for: ${email}`);
            try {
                // Run Puppeteer
                const cookies = await loginAndExtractCookies(email, password);
                
                // Update MySQL
                await pool.query(
                    `UPDATE linkedin_account_configs 
                     SET is_valid = 1, 
                         needs_browser_refresh = 0,
                         last_refreshed_at = NOW(),
                         linkedin_cookie = ?,
                         cookie_header = ?,
                         linkedin_csrf_token = ?,
                         csrf_token = ?,
                         li_at = ?
                     WHERE config_name = ?`,
                    [
                        cookies.linkedin_cookie,
                        cookies.linkedin_cookie,
                        cookies.linkedin_csrf_token,
                        cookies.linkedin_csrf_token,
                        cookies.li_at,
                        email
                    ]
                );

                console.log(`[Orchestrator] ✅ Successfully refreshed and updated SQL for ${email}`);
                
                // Notify via GChat webhook
                await sendNotification(`✅ Successfully refreshed LinkedIn cookie for account: *${email}*`);
                
            } catch (err) {
                console.error(`[Orchestrator] ❌ Failed to refresh cookie for ${email}:`, err.message);
                await sendNotification(`❌ Failed to refresh LinkedIn cookie for account: *${email}*\nError: ${err.message}`);
            }
        }
    } catch (err) {
        console.error('[Orchestrator] Error processing invalid cookies:', err.message);
    }
}

// Start polling loop every 5 minutes (300000 ms)
const POLLING_INTERVAL = 300000;

async function start() {
    console.log('[Orchestrator] Booting SQL Cookie Orchestrator...');
    
    // Run immediately on start
    await processInvalidCookies();

    // Set up polling
    setInterval(async () => {
        await processInvalidCookies();
    }, POLLING_INTERVAL);
}

start();

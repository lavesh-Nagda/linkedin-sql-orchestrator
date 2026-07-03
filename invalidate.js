require('dotenv').config();
const { getPool } = require('./db');

async function invalidate() {
    let pool;
    try {
        pool = await getPool();
        const [result] = await pool.query('UPDATE linkedin_account_configs SET is_valid = 0');
        console.log(`Updated ${result.affectedRows} rows to is_valid = 0.`);
    } catch (e) {
        console.error(e);
    } finally {
        process.exit(0);
    }
}
invalidate();

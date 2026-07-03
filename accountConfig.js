const DEFAULT_MANAGED_ACCOUNT_EMAILS = [
    'lavesh@uplers.in',
    'laveshmfins@gmail.com',
    'laveshnagdaaa@gmail.com',
    'laveshuplers@gmail.com'
];

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

const MANAGED_ACCOUNT_EMAILS = DEFAULT_MANAGED_ACCOUNT_EMAILS.map(normalizeEmail);
const PRIMARY_COOKIE_SLOTS = 3;
const RESERVE_COOKIE_SLOTS = 1;
const MAX_COOKIE_RETRIES = 3;

function isManagedAccountEmail(email) {
    return MANAGED_ACCOUNT_EMAILS.includes(normalizeEmail(email));
}

module.exports = {
    DEFAULT_MANAGED_ACCOUNT_EMAILS,
    MANAGED_ACCOUNT_EMAILS,
    PRIMARY_COOKIE_SLOTS,
    RESERVE_COOKIE_SLOTS,
    MAX_COOKIE_RETRIES,
    normalizeEmail,
    isManagedAccountEmail
};

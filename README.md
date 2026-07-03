# LinkedIn SQL Cookie Orchestrator

This is a standalone Node.js tool designed to run in the background. It continuously monitors the `ATSdb` MySQL database (`linkedin_account_configs` table). Whenever the main Laravel application invalidates a cookie (`is_valid = 0`), this tool instantly detects it, uses Puppeteer to automatically log into LinkedIn, bypassing layout variations, extracts fresh session cookies, and updates the SQL database securely.

## Setup Instructions

### 1. Requirements
- **Node.js**: v18 or higher recommended.
- **npm**: To install dependencies.

### 2. Installation
Run the following command in this directory to install the required dependencies:
```bash
npm install
```

### 3. Environment Variables
For security, the actual database password and LinkedIn passwords are NOT committed to Git.
1. Copy the `.env.example` file and rename it to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Open `.env` and fill in the missing fields:
   - `DB_PASSWORD`: The MySQL database password.
   - `LAVESH_UPLERS_IN_PASS`: LinkedIn password for `lavesh@uplers.in`.
   - `LAVESHM_FINS_PASS`: LinkedIn password for `laveshmfins@gmail.com`.
   - `LAVESH_NAGDAAA_PASS`: LinkedIn password for `laveshnagdaaa@gmail.com`.
   - `LAVESH_UPLERS_GMAIL_PASS`: LinkedIn password for `laveshuplers@gmail.com`.

### 4. Running the Tool
To start the background worker, run:
```bash
node index.js
```
*Note: To run this permanently on a server, it is recommended to use `pm2` or `forever`:*
```bash
npm install -g pm2
pm2 start index.js --name "linkedin-sql-orchestrator"
```

## How It Works
- The tool queries the database every 5 minutes.
- If it finds any row with `is_active = 1` and `is_valid = 0`, it opens a headless Chrome browser (Puppeteer) and logs in.
- The Puppeteer script handles all dynamic variations of the LinkedIn login page natively.
- Once successfully logged in, it extracts the `li_at` and `JSESSIONID` cookies.
- It immediately writes the new cookies back into the SQL database, marking `is_valid = 1`.

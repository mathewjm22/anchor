# Anchor — CBT · ACT Companion

Full-stack mobile-first CBT/ACT check-in, text-quarantine, box breathing, longitudinal calendar, and clinician session brief app powered by **Cloudflare Workers**, **Cloudflare D1 (SQLite)**, and **Google AI Studio (Gemini API)**.

## Quick Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Create your Cloudflare D1 database:
   ```bash
   npx wrangler login
   npx wrangler d1 create anchor-db
   ```
   Copy the `database_id` into `wrangler.jsonc`.
3. Apply migrations:
   ```bash
   npm run db:migrate:local
   npm run db:migrate:remote
   ```
4. Set Worker secrets:
   ```bash
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put ANCHOR_ACCESS_TOKEN
   ```
5. Add `CLOUDFLARE_API_TOKEN` (with **Workers Scripts: Edit** and **D1: Edit** permissions) and `CLOUDFLARE_ACCOUNT_ID` to your GitHub repository secrets, then push to `main`.

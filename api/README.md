# Foundations Table bug reports

Run these commands from the `api/` directory. Install the pinned Wrangler CLI first (`npm ci`), then create the D1 database for reports and the KV namespace for JPEG screenshots.

```sh
npx wrangler d1 create foundations-api
npx wrangler kv namespace create SHOTS
```

Replace the two `REPLACE_ME` values in `api/wrangler.jsonc` with the database ID and KV namespace ID printed by those commands. Apply the schema, enter the admin password at the secret prompt, and deploy the Worker.

```sh
npx wrangler d1 execute foundations-api --remote --file=schema.sql
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put RATE_LIMIT_SECRET
npx wrangler deploy
```

## Local development

Create a private `api/.dev.vars` containing `ADMIN_PASSWORD=...`, `RATE_LIMIT_SECRET=...`, and `DEV_ORIGINS=http://localhost:8124,http://127.0.0.1:8124`, substituting your local values. Keep this file out of version control. Initialize the local database and start the Worker.

```sh
npx wrangler d1 execute foundations-api --local --file=schema.sql
npx wrangler dev
```

Use the Worker URL printed by Wrangler when testing from the game preview at `http://localhost:8124` or `http://127.0.0.1:8124`.

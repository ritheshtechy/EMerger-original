// Start the server. The database, Google sign-in and the midnight job (pg_cron) all live in Supabase.
const { createApp } = require('./app');
const { getPool } = require('./db');

for (const k of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_DB_URL'])
  if (!process.env[k]) console.warn(`Warning: ${k} is not set`);

getPool().query('select 1').then(() => console.log('Connected to Supabase Postgres'), e => console.error('Database connection failed:', e.message));
const port = Number(process.env.PORT) || 8080;
createApp().listen(port, () => console.log(`Emerger listening on :${port}`));

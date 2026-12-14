// Start the server: connect to MongoDB, prepare collections, schedule the daily job, listen.
const mongoose = require('mongoose');
const cron = require('node-cron');
const M = require('./models');
const actions = require('./services/actions');
const live = require('./live');
const { createApp } = require('./app');

async function main() {
  for (const k of ['MONGODB_URI', 'JWT_SECRET', 'OWNER_EMAIL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_URL'])
    if (!process.env[k]) console.warn(`Warning: ${k} is not set`);
  mongoose.set('strictQuery', true);
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/emerger');
  await M.init();

  // Daily job at midnight India time. It is idempotent, so the Render Cron Job (POST /api/cron/daily) may also run it.
  if (process.env.DISABLE_CRON !== '1')
    cron.schedule('0 0 * * *', async () => {
      try { await actions.call('daily_job', { system: true }); live.changed(); console.log('daily job ok'); }
      catch (e) { console.error('daily job failed', e); }
    }, { timezone: 'Asia/Kolkata' });

  const port = Number(process.env.PORT) || 8080;
  createApp().listen(port, () => console.log(`Emerger listening on :${port}`));
}

main().catch(e => { console.error(e); process.exit(1); });

// The Express app: JSON API under /api, and the built React app for everything else.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const auth = require('./auth');
const live = require('./live');
const actions = require('./services/actions');
const { state, table, out } = require('./services/state');
const { AppError } = require('./lib/errors');

function createApp({ clientDir = path.join(__dirname, '../../client/dist'), limits = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the app

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'"], fontSrc: ["'self'"], objectSrc: ["'none'"],
        baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"], workerSrc: ["'self'"], manifestSrc: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: 'deny' },
  }));
  app.use((_req, res, next) => { res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); next(); });

  const api = express.Router();
  if (limits) {
    api.use(rateLimit({ windowMs: 60000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));
    api.use('/auth', rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false }));
  }
  api.use(cookieParser());
  api.use(express.json({ limit: '64kb' }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Cross-site request protection: writes must be same-origin JSON (forms cannot send that without CORS).
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (!req.is('application/json')) return res.status(415).json({ error: 'Send JSON' });
    const o = req.get('origin');
    if (o && new URL(o).host !== req.get('host')) return res.status(403).json({ error: 'Cross-site request refused' });
    next();
  });

  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get('/auth/google', auth.start);
  api.get('/auth/google/callback', auth.callback);

  // Scheduled daily job (Render Cron Job or any scheduler): POST with Authorization: Bearer CRON_SECRET
  api.post('/cron/daily', async (req, res, next) => {
    const want = process.env.CRON_SECRET || '';
    const got = (req.get('authorization') || '').replace(/^Bearer /, '');
    if (!want || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return res.status(401).json({ error: 'Unauthorized' });
    try { await actions.call('daily_job', { system: true }); live.changed(); res.json({ ok: true }); } catch (e) { next(e); }
  });

  api.use(auth.session);
  api.post('/auth/logout', auth.logout);
  api.get('/me', async (req, res) => {
    const { sub, email, me } = req.ctx;
    res.json({ user: sub ? { email } : null, profile: me ? out(me) : null, isOwnerEmail: await actions.call('is_owner_email', req.ctx) });
  });
  api.get('/state', async (req, res, next) => {
    if (!req.ctx.me) return res.status(401).json({ error: 'Please sign in' });
    try { res.json(await state(req.ctx)); } catch (e) { next(e); }
  });
  api.get('/events', live.events);
  api.post('/rpc/:name', async (req, res, next) => {
    try {
      const data = await actions.call(req.params.name, req.ctx, req.body);
      if (!actions.READS.has(req.params.name)) live.changed();
      res.json({ data: data ?? null });
    } catch (e) { next(e); }
  });
  api.get('/export/:table', async (req, res, next) => {
    if (!req.ctx.me || req.ctx.me.role !== 'owner') return res.status(403).json({ error: 'Owner only' });
    try {
      const rows = await table(req.params.table, Math.min(Number(req.query.limit) || 10000, 10000));
      if (!rows) return res.status(404).json({ error: 'Unknown table' });
      res.json({ data: rows });
    } catch (e) { next(e); }
  });
  api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  // Errors: rule violations get their message; anything else is logged and hidden.
  api.use((err, _req, res, _next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Nothing was changed.' });
  });
  app.use('/api', api);

  // The React app (built by `npm run build` in client/)
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir, {
      index: false,
      setHeaders: (res, p) => {
        if (p.endsWith('sw.js') || p.endsWith('.html') || p.endsWith('.webmanifest')) res.set('Cache-Control', 'no-cache');
        else if (p.includes(path.sep + 'assets' + path.sep)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    // Unknown files 404; any other path is a screen of the single-page app.
    app.get('*', (req, res) => {
      if (/\.[a-z0-9]+$/i.test(req.path)) return res.status(404).send('Not found');
      res.set('Cache-Control', 'no-cache'); res.sendFile(path.join(clientDir, 'index.html'));
    });
  }
  return app;
}

module.exports = { createApp };

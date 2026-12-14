// The Express app: JSON API under /api, and the built React app for everything else.
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const auth = require('./auth');
const rpc = require('./rpc');
const { me, state, exportTable } = require('./state');

function createApp({ clientDir = path.join(__dirname, '../../client/dist'), serveClient = true, limits = true, verify } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render puts one proxy in front of the app

  // The browser talks to this server and, for Google sign-in and live updates, to Supabase.
  let sb = '';
  try { sb = new URL(process.env.SUPABASE_URL).host; } catch { /* not configured */ }
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'", ...(sb ? ['https://' + sb, 'wss://' + sb] : [])], fontSrc: ["'self'"],
        objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"], workerSrc: ["'self'"], manifestSrc: ["'self'"],
      },
    },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: 'deny' },
  }));
  app.use((_req, res, next) => { res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); next(); });

  const api = express.Router();
  if (limits) api.use(rateLimit({ windowMs: 60000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));
  api.use(express.json({ limit: '64kb' }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON' });
    next();
  });

  api.get('/health', (_req, res) => res.json({ ok: true }));
  // Public values the browser needs to sign in with Supabase (the anon key is meant to be public).
  api.get('/config', (_req, res) => res.json({ supabaseUrl: process.env.SUPABASE_URL || '', supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '' }));

  api.use(auth.middleware(verify));
  const need = (req, res) => { if (!req.user) { res.status(401).json({ error: 'Please sign in' }); return false; } return true; };
  api.get('/me', async (req, res, next) => {
    if (!need(req, res)) return;
    try { res.json(await me(req.user)); } catch (e) { next(rpc.translate(e)); }
  });
  api.get('/state', async (req, res, next) => {
    if (!need(req, res)) return;
    try { const d = await state(req.user); if (!d) return res.status(403).json({ error: 'Join first' }); res.json(d); } catch (e) { next(rpc.translate(e)); }
  });
  api.post('/rpc/:name', async (req, res, next) => {
    try { res.json({ data: (await rpc.call(req.user, req.params.name, req.body)) ?? null }); } catch (e) { next(e); }
  });
  api.get('/export/:table', async (req, res, next) => {
    if (!need(req, res)) return;
    try {
      const rows = await exportTable(req.user, req.params.table, Math.min(Number(req.query.limit) || 10000, 10000));
      if (rows === undefined) return res.status(404).json({ error: 'Unknown table' });
      if (rows === null) return res.status(403).json({ error: 'Owner only' });
      res.json({ data: rows });
    } catch (e) { next(rpc.translate(e)); }
  });
  api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  // Rule violations get their message; anything else is logged and hidden.
  api.use((err, _req, res, _next) => {
    if (err instanceof rpc.AppError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Nothing was changed.' });
  });
  app.use('/api', api);

  // The React app (built by `npm run build` in client/)
  if (serveClient && fs.existsSync(clientDir)) {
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

// Google sign-in (OAuth 2.0 authorization code flow) and a signed session cookie.
// The cookie holds { sub, email } from Google's verified ID token; the profile is looked up on every request.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const M = require('./models');

const COOKIE = 'emg', STATE = 'emg_state', DAYS = 30;
const prod = () => process.env.NODE_ENV === 'production';
const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error('JWT_SECRET must be set (at least 32 characters)');
  return s;
};
const cookieOpts = maxAge => ({ httpOnly: true, secure: prod(), sameSite: 'lax', path: '/', maxAge });
const redirectUri = () => (process.env.PUBLIC_URL || 'http://localhost:8080').replace(/\/$/, '') + '/api/auth/google/callback';
const client = () => new OAuth2Client(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, redirectUri());

const sign = (sub, email) => jwt.sign({ sub, email }, secret(), { expiresIn: DAYS + 'd', algorithm: 'HS256' });

function start(req, res) {
  if (!process.env.GOOGLE_CLIENT_ID) return res.status(500).send('Google sign-in is not configured (GOOGLE_CLIENT_ID).');
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie(STATE, state, cookieOpts(10 * 60 * 1000));
  res.redirect(client().generateAuthUrl({ scope: ['openid', 'email', 'profile'], state, prompt: 'select_account', access_type: 'online' }));
}

async function callback(req, res) {
  const back = msg => res.redirect('/' + (msg ? '?login_error=' + encodeURIComponent(msg) : ''));
  try {
    const { code, state, error } = req.query;
    res.clearCookie(STATE, { path: '/' });
    if (error) return back('Google sign-in was cancelled.');
    if (!code || !state || state !== req.cookies[STATE]) return back('Sign-in expired. Please try again.');
    const c = client();
    const { tokens } = await c.getToken(String(code));
    const t = await c.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID });
    const p = t.getPayload();
    if (!p || !p.sub || !p.email || !p.email_verified) return back('Your Google email is not verified.');
    const email = p.email.toLowerCase();
    // A profile migrated from Supabase has no google_sub yet: link it by its verified Google email, once.
    if (!(await M.Profile.exists({ google_sub: p.sub })))
      await M.Profile.updateOne({ email, google_sub: { $exists: false } }, { $set: { google_sub: p.sub } });
    res.cookie(COOKIE, sign(p.sub, email), cookieOpts(DAYS * 86400000));
    back('');
  } catch (e) {
    console.error('google callback', e.message);
    back('Could not sign in with Google. Please try again.');
  }
}

// Fills req.ctx = { sub, email, me } (me = profile or null). Never throws.
async function session(req, _res, next) {
  req.ctx = { sub: null, email: null, me: null };
  const tok = req.cookies && req.cookies[COOKIE];
  if (tok) {
    try {
      const { sub, email } = jwt.verify(tok, secret(), { algorithms: ['HS256'] });
      req.ctx = { sub, email, me: await M.Profile.findOne({ google_sub: sub }).lean() };
    } catch { /* bad or expired cookie: treated as signed out */ }
  }
  next();
}

function logout(_req, res) { res.clearCookie(COOKIE, { path: '/' }); res.json({ ok: true }); }

module.exports = { start, callback, session, logout, sign, COOKIE };

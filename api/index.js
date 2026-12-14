// Vercel serverless function: the whole Express API. vercel.json sends every /api/* request here.
// The React app is served by Vercel's CDN from client/dist.
const { createApp } = require('../server/src/app');

module.exports = createApp({ serveClient: false });

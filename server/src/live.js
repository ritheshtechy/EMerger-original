// Live updates with Server-Sent Events. After any change we send a tiny "changed" ping
// (no data); each open app then reloads what it is allowed to see.
const clients = new Set();

function events(req, res) {
  if (!req.ctx.me) return res.status(401).end();
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  clients.add(res);
  const ka = setInterval(() => res.write(': ka\n\n'), 25000);
  req.on('close', () => { clearInterval(ka); clients.delete(res); });
}

let t = null;
function changed() {
  clearTimeout(t);
  t = setTimeout(() => { for (const c of clients) c.write('event: changed\ndata: 1\n\n'); }, 150);
}

module.exports = { events, changed, clients };

// Talks to the Express API. The session is an httpOnly cookie, so there is no token in JavaScript.
export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; this.server = true; }
}

async function req(method, path, body) {
  let r;
  try {
    r = await fetch('/api' + path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    const e = new Error('Network problem. Please try again. Nothing was changed.'); e.network = true; throw e;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(j.error || 'Something went wrong', r.status);
  return j;
}

export const api = {
  me: () => req('GET', '/me'),
  state: () => req('GET', '/state'),
  rpc: async (name, args = {}) => (await req('POST', '/rpc/' + name, args)).data,
  exportTable: async (t, limit) => (await req('GET', '/export/' + t + (limit ? '?limit=' + limit : ''))).data,
  logout: () => req('POST', '/auth/logout', {}),
  googleUrl: '/api/auth/google',
};

// Live updates: the server sends "changed"; we reload. Returns a stop function.
export function listen(onChange) {
  if (typeof EventSource === 'undefined') return () => {};
  const es = new EventSource('/api/events', { withCredentials: true });
  es.addEventListener('changed', onChange);
  return () => es.close();
}

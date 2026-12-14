// PIN lock (local to this device; the real security is the Google login + server rules).
// The PIN is never stored: only a PBKDF2-SHA256 hash with a random salt.
const PIN_IT = 600000;
const b64 = u => btoa(String.fromCharCode(...u));
const unb = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const key = uid => 'emerger-pin:' + uid;

export const hasPin = uid => { try { return !!localStorage.getItem(key(uid)); } catch { return false; } };
export const pinLen = uid => { try { return (JSON.parse(localStorage.getItem(key(uid)) || 'null') || {}).n || 0; } catch { return 0; } };

async function hp(pin, salt, it) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb(salt), iterations: it || 150000, hash: 'SHA-256' }, k, 256)));
}
export async function checkPin(uid, pin) {
  const v = JSON.parse(localStorage.getItem(key(uid)) || 'null');
  return !!v && await hp(pin, v.s, v.i) === v.h;
}
export async function savePin(uid, pin) {
  const s = b64(crypto.getRandomValues(new Uint8Array(16)));
  localStorage.setItem(key(uid), JSON.stringify({ s, i: PIN_IT, n: pin.length, h: await hp(pin, s, PIN_IT) }));
}
export const removePin = uid => localStorage.removeItem(key(uid));

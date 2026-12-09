const C='emerger-v2',F=['./','index.html','app.js','extras.js','config.js','vendor/supabase.js','vendor/jspdf.umd.min.js','vendor/qrcode.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(_){d={body:e.data?e.data.text():''}}
 e.waitUntil((async()=>{const cl=await clients.matchAll({type:'window',includeUncontrolled:true});
  const safari=/AppleWebKit/.test(navigator.userAgent)&&!/Chrome|Chromium|Edg/.test(navigator.userAgent); // Safari requires every push to show
  if(!safari&&cl.some(c=>c.visibilityState==='visible'))return; // the open app shows its own banner
  await self.registration.showNotification(d.title||'Emerger Loan',{body:d.body||'',icon:'icon-192.png',badge:'icon-192.png',tag:'emerger-'+(d.id||'n'),data:{url:'./'}})})())});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c)return c.focus()}return clients.openWindow('./')}))});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
 e.respondWith(fetch(e.request).then(r=>{const c=r.clone();caches.open(C).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request)))});

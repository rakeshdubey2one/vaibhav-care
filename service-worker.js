const CACHE_NAME="vaibhav-care-shell-v12";
const CORE=["./","./index.html","./styles.css","./app.js","./libre-import.js","./health-insights.js","./manifest.webmanifest","./icons/icon-192.png","./icons/icon-512.png","./icons/maskable-512.png"];
self.addEventListener("install",event=>{event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(CORE)));self.skipWaiting();});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE_NAME).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",event=>{const req=event.request;if(req.method!=="GET"||new URL(req.url).origin!==self.location.origin)return;const url=new URL(req.url);const appAsset=[".html",".js",".css",".webmanifest"].some(ext=>url.pathname.endsWith(ext))||url.pathname.endsWith("/");if(appAsset){event.respondWith(fetch(req,{cache:"no-store"}).then(response=>{if(response&&response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(req,copy));}return response;}).catch(()=>caches.match(req,{ignoreSearch:true}).then(cached=>cached||caches.match("./index.html"))));return;}if(url.pathname.endsWith(".mp3")){event.respondWith(caches.match(req).then(cached=>cached||fetch(req).then(response=>{if(response&&response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(req,copy));}return response;})));return;}event.respondWith(caches.match(req).then(cached=>cached||fetch(req)));});

// Tapping an insulin reminder notification focuses the open app (or opens it) on the insulin form.
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  const target=new URL("./?log=insulin",self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const client of list){
      if(client.url.startsWith(self.registration.scope)&&"focus"in client){client.postMessage({type:"open-entry",entry:"insulin"});return client.focus();}
    }
    return self.clients.openWindow(target);
  }));
});

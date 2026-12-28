/** Opt-in, one public landing-page view only. No account/report data. */
export function safeLanding(location, navigator, referrer, hostname){
 return location.protocol === 'https:' && location.hostname === hostname &&
   location.pathname === '/' && !location.search && !location.hash && !referrer &&
   navigator.globalPrivacyControl !== true && !['1','yes'].includes(String(navigator.doNotTrack||globalThis.doNotTrack||'').toLowerCase());
}
export function mountVisitAnalytics(hostname, {eligible=()=>true, privateActivity=()=>false}={}){
 const box=document.querySelector('#visit-analytics'); if(!box)return;
 const storageKey='public-visit-analytics-disabled-v1';
 let disabled=false, started=false, sent=false;
 const noAttribution=()=>{try{return localStorage.getItem('__va_attribution')===null}catch{return false}};
 try{disabled=localStorage.getItem(storageKey)==='1'}catch{disabled=true}
 const safe=()=>!disabled&&noAttribution()&&safeLanding(location,navigator,document.referrer,hostname)&&eligible()&&!privateActivity();
 const allow=box.querySelector('[data-visit-allow]'),off=box.querySelector('[data-visit-off]'),status=box.querySelector('[data-visit-status]');
 if(!safe()) {box.hidden=true;return}
 box.hidden=false;
 off.addEventListener('click',()=>{disabled=true;try{localStorage.setItem(storageKey,'1')}catch{};allow.disabled=true;off.disabled=true;status.textContent='Visits will not be counted in this browser.'});
 allow.addEventListener('click',()=>{
  if(started||window.va||!safe())return;started=true;allow.disabled=true;
  // Register the filter BEFORE loading Vercel's same-origin official script.
  // A nonempty referrer, deep link, private state or later navigation fails closed.
  window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};
  window.va('beforeSend',event=>{
   if(sent||!safe()||event?.type!=='pageview')return null;
   let url;try{url=new URL(event.url)}catch{return null}
   if(url.origin!==location.origin||url.pathname!=='/'||url.search||url.hash)return null;
   sent=true;status.textContent='One anonymous visit allowed. No activity inside the app is tracked.';
   return {...event,url:location.origin+'/'};
  });
  const script=document.createElement('script');script.src='/_vercel/insights/script.js';script.referrerPolicy='no-referrer';script.defer=true;script.dataset.disableAutoTrack='1';script.dataset.viewEndpoint='/_vercel/insights/view';
  script.onload=()=>{if(safe())window.va('pageview',{path:'/'});};
  script.onerror=()=>{status.textContent='Visit counting is unavailable; nothing else is collected.'};
  document.head.append(script);
 });
}

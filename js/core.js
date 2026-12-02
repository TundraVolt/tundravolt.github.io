/* =====================================================================
   TUNDRAVOLT SaaS — core: startup, login, sign-up, menus, notifications,
   billing slips and shared helpers. Role pages are in landlord.js,
   tenant.js and admin.js.
   ===================================================================== */

/* ---------- splash: 0V → 220V ---------- */
(function splash(){
  document.getElementById('scredit').textContent = CREDIT;
  const el=document.getElementById('splash'), v=document.getElementById('sv'), st=document.getElementById('sst'), t0=performance.now();
  (function tick(t){ const p=Math.min(1,(t-t0-100)/950); if(p>0) v.textContent=Math.round(220*p)+'V';
    if(p<1) requestAnimationFrame(tick); else { st.textContent='Fully charged'; el.classList.add('flash'); } })(t0);
  setTimeout(()=>el.classList.add('out'),1300);
  setTimeout(()=>el.remove(),1700);
})();

/* ---------- install as app + service worker ---------- */
let installEvt=null;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); installEvt=e; });
addEventListener('appinstalled', ()=>{ installEvt=null; toast('TundraVolt installed ✓'); });
const swReady = ('serviceWorker' in navigator)
  ? navigator.serviceWorker.register('sw.js').then(()=>navigator.serviceWorker.ready).catch(()=>null)
  : Promise.resolve(null);
function clearBadge(){ if('clearAppBadge' in navigator) navigator.clearAppBadge().catch(()=>{}); }
addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='visible') clearBadge(); });

async function installApp(){
  closeModal();
  if(isStandalone()) return toast('TundraVolt is already installed ✓');
  if(installEvt){ installEvt.prompt(); const r=await installEvt.userChoice; installEvt=null; if(r.outcome!=='accepted') toast('Install cancelled','bad'); return; }
  openModal(`<h3>📲 Install TundraVolt</h3>${isIOS
    ? `<p>On iPhone (Safari):</p><ol><li>Tap the <b>Share</b> button (square with arrow ↑)</li><li>Tap <b>Add to Home Screen</b></li><li>Tap <b>Add</b></li></ol>`
    : `<p>In Chrome:</p><ol><li>Tap the <b>⋮</b> menu (top right)</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b></li><li>Tap <b>Install</b></li></ol>`}
    <button class="btn ghost" onclick="closeModal()">OK</button>`);
}

/* ---------- push notifications ---------- */
const pushConfigured = () => !VAPID_PUBLIC_KEY.startsWith('PASTE');
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function b64ToU8(s){ const p='='.repeat((4-s.length%4)%4), b=atob((s+p).replace(/-/g,'+').replace(/_/g,'/')); return Uint8Array.from(b,c=>c.charCodeAt(0)); }
async function pushStatus(){
  if(!pushConfigured()) return 'unsupported';
  if(!pushSupported()) return isIOS && !isStandalone() ? 'ios-install' : 'unsupported';
  if(Notification.permission==='denied') return 'denied';
  const reg=await swReady; if(!reg) return 'unsupported';
  const sub=await reg.pushManager.getSubscription();
  return (sub && Notification.permission==='granted') ? 'on' : 'off';
}
async function enableNotifications(){
  try{
    if(!pushConfigured()) return toast('Push notifications are not set up yet.','bad');
    if(!pushSupported()) return toast(isIOS?'Install TundraVolt to the Home Screen first, then open it from there.':'This browser cannot do notifications.','bad');
    const perm = await Notification.requestPermission();
    if(perm!=='granted') return toast('Notifications were not allowed.','bad');
    const reg = await swReady;
    let sub = await reg.pushManager.getSubscription();
    if(!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey:b64ToU8(VAPID_PUBLIC_KEY) });
    const j = sub.toJSON();
    const { error } = await sb.from('push_subscriptions').upsert(
      { user_id: me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0,200) },
      { onConflict:'endpoint' });
    if(error) return toast('Could not save: '+error.message,'bad');
    toast('🔔 Notifications are ON');
    render();
  }catch(err){ toast('Notification error: '+err.message,'bad'); }
}
async function notifCard(text){
  const box=document.getElementById('notifBox'); if(!box) return;
  const s=await pushStatus();
  if(s==='on'||s==='unsupported'){ box.innerHTML=''; return; }
  box.innerHTML = `<div class="banner warn"><div><b>🔔 Turn on notifications</b><br>
    <small>${s==='denied'?'Notifications are blocked. Allow them in your phone\'s site/app settings.'
      : s==='ios-install'?'On iPhone, install TundraVolt to the Home Screen first.' : esc(text)}</small></div>
    ${s==='off'?'<button class="btn sm" onclick="enableNotifications()">Turn on</button>'
      : s==='ios-install'?'<button class="btn sm" onclick="installApp()">How?</button>':''}</div>`;
}

/* =====================================================================
   STATE + HELPERS
   ===================================================================== */
const app = document.getElementById('app');
const configured = !SUPABASE_URL.startsWith('PASTE') && !SUPABASE_ANON_KEY.startsWith('PASTE');
const libLoaded  = typeof window.supabase !== 'undefined';
const sb = (configured && libLoaded) ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const FALLBACK_PLANS = [
  { code:'free',  name:'Free',  unit_limit:2,  price_monthly:0,   price_yearly:0,    sort:1 },
  { code:'basic', name:'Basic', unit_limit:10, price_monthly:149, price_yearly:1490, sort:2 },
  { code:'pro',   name:'Pro',   unit_limit:50, price_monthly:349, price_yearly:3490, sort:3 },
];

let me = null;            // logged-in profile
let tab = 'home';
const S = { plans:FALLBACK_PLANS, settings:{}, landlord:null, units:[], readings:[], mainBills:[],
            tenants:[], payments:[], notifications:[], unread:0 };

const peso = n => new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n||0));
const num  = (n,d=2) => Number(n||0).toLocaleString('en-PH',{minimumFractionDigits:d,maximumFractionDigits:d});
const esc  = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Billing month November 2026 → "Month of October – November 2026"
const monthLabel = (d, prefix=true) => {
  const [y,m]=d.split('-').map(Number);
  const end=new Date(y,m-1,1), start=new Date(y,m-2,1);
  const mn = dt => dt.toLocaleDateString('en-PH',{month:'long'});
  const txt = start.getFullYear()===end.getFullYear()
    ? `${mn(start)} – ${mn(end)} ${y}` : `${mn(start)} ${start.getFullYear()} – ${mn(end)} ${y}`;
  return prefix ? 'Month of '+txt : txt;
};
const shortMonth = d => { const [y,m]=d.split('-'); return new Date(+y,+m-1,1).toLocaleDateString('en-PH',{month:'short'}); };
const dateLabel  = d => d ? new Date(String(d).length===10 ? d+'T00:00:00' : d).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}) : '—';
const timeAgo    = d => { const s=(Date.now()-new Date(d))/1000; if(s<60) return 'just now'; if(s<3600) return Math.floor(s/60)+' min ago';
  if(s<86400) return Math.floor(s/3600)+' h ago'; if(s<604800) return Math.floor(s/86400)+' d ago'; return dateLabel(d); };
const today      = () => { const t=new Date(); t.setMinutes(t.getMinutes()-t.getTimezoneOffset()); return t.toISOString().slice(0,10); };
const thisMonth  = () => today().slice(0,7);
const toEmail    = u => u.includes('@') ? u : `${u}@${EMAIL_DOMAIN}`;
const unpaidOf   = rs => rs.filter(r=>!r.is_paid).reduce((a,r)=>a+Number(r.amount),0);
const sum        = (rs,k) => rs.reduce((a,r)=>a+Number(r[k]||0),0);
const planOf     = code => S.plans.find(p=>p.code===code) || FALLBACK_PLANS[0];
const unitOf     = id => S.units.find(u=>u.id===id);
const mainBillOf = month => S.mainBills.find(b=>b.billing_month===month);
const daysLeft   = ts => ts ? Math.ceil((new Date(ts) - Date.now())/86400000) : null;
const cleanErr   = m => String(m||'').replace(/^(UNIT_LIMIT|NO_MAIN_BILL):\s*/,'');
const badge = r => r.is_paid
  ? `<span class="badge ok">PAID${r.paid_date?' · '+dateLabel(r.paid_date):''}</span>`
  : `<span class="badge bad">UNPAID</span>`;
const usernameOk = u => /^[a-z0-9._-]{3,20}$/.test(u);

let toastTimer;
function toast(msg, type='good'){
  const t=document.getElementById('toast'); t.textContent=msg; t.className='show '+type;
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.className='',3200);
}
function openModal(html, wide){ const b=document.getElementById('modalBox'); b.className='modal-box'+(wide?' wide':''); b.innerHTML=html; document.getElementById('modal').classList.remove('hidden'); }
function closeModal(){ document.getElementById('modal').classList.add('hidden'); }
function busy(btn, on, label){ if(!btn) return; btn.disabled=on; if(label) btn.textContent=label; }

// A separate client so the logged-in user stays logged in while creating another login
function tempClient(){
  return supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY,
    { auth:{ persistSession:false, autoRefreshToken:false, detectSessionInUrl:false, storageKey:'tv-tmp-'+Date.now() } });
}
function signUpError(error){
  const m=(error?.message||'').toLowerCase();
  if(m.includes('registered') || m.includes('already')) return 'That username is already taken.';
  if(m.includes('database error')) return 'That username is already taken (or the database is not set up yet).';
  if(m.includes('password')) return 'Password must be at least 6 characters.';
  if(m.includes('rate limit') || m.includes('too many')) return 'Too many sign-ups right now. Please wait a minute and try again.';
  return error?.message || 'Could not create the account.';
}

/* =====================================================================
   STARTUP
   ===================================================================== */
async function boot(){
  clearBadge();
  if(configured && !libLoaded){
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">📡</div>
      <h2>No internet</h2><p class="muted">TundraVolt needs internet to load your bills. Check your Wi-Fi or data, then try again.</p>
      <button class="btn big" onclick="location.reload()">🔄 Try again</button></div></div>`;
    return;
  }
  if(!configured){
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">⚡</div>
      <h2>Almost ready!</h2><p class="muted">Open <b>js/config.js</b> and paste your Supabase URL and anon key (see README).</p></div></div>`;
    return;
  }
  loadPlans();
  const { data:{ session } } = await sb.auth.getSession();
  if(!session) return renderLanding();
  const { data:prof, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if(error || !prof){
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">⚡</div><h2>Account problem</h2>
      <p class="muted">${esc(error?.message || 'No profile found for this login. Was supabase.sql run in Supabase?')}</p>
      <button class="btn" onclick="logout()">Back to login</button></div></div>`;
    return;
  }
  me = prof;
  const h = location.hash.replace('#','');
  tab = me.role==='super_admin' ? (['home','payments','landlords','settings'].includes(h)?h:'home')
      : me.role==='landlord'    ? (['home','add','bills','units','plan','settings'].includes(h)?h:'home') : 'home';
  await loadAll();
  render();
}

async function loadPlans(){
  const { data } = await sb.from('plans').select('*').order('sort');
  if(data && data.length) S.plans = data;
}

async function loadAll(){
  const loaders = { super_admin: loadAdmin, landlord: loadLandlord, tenant: loadTenant };
  await Promise.all([ (loaders[me.role]||loadTenant)(), loadNotifications(), loadPlans(),
    sb.from('app_settings').select('*').eq('id',1).maybeSingle().then(r=>{ S.settings=r.data||{}; }) ]);
}

async function loadNotifications(){
  const { data } = await sb.from('notifications').select('*').order('created_at',{ascending:false}).limit(40);
  S.notifications = data || [];
  S.unread = S.notifications.filter(n=>!n.is_read).length;
}

function render(){
  document.body.classList.toggle('has-nav', me && me.role!=='tenant');
  if(!me) return renderLanding();
  if(me.role==='super_admin') return renderAdmin();
  if(me.role==='landlord') return renderLandlord();
  return renderTenant();
}
function setTab(t){ tab=t; history.replaceState(null,'','#'+t); render(); window.scrollTo(0,0); }
async function refreshAll(){ closeModal(); await loadAll(); render(); toast('Updated ✓'); }

/* =====================================================================
   PUBLIC LANDING PAGE + LOGIN + SIGN-UP
   ===================================================================== */
let landingCycle = 'monthly';
function priceBlock(p, cycle){
  if(!Number(p.price_monthly)) return `<div class="price">₱0<span> forever</span></div>`;
  return cycle==='yearly'
    ? `<div class="price">${peso(p.price_yearly).replace('.00','')}<span> /year</span></div><small class="ok">2 months free · ${peso(p.price_yearly/12)}/mo</small>`
    : `<div class="price">${peso(p.price_monthly).replace('.00','')}<span> /month</span></div>`;
}
function planFeatures(p){
  return `<ul><li>Up to <b>${p.unit_limit}</b> units</li><li>Tenant view-only accounts</li><li>Billing slips (print / screenshot)</li>
    <li>Fixed rate or rate from main bill</li><li>Push notifications</li>${p.code!=='free'?'<li>Priority help</li>':''}</ul>`;
}
function renderLanding(){
  document.body.classList.remove('has-nav');
  app.innerHTML = `<main class="wrap">
    <div class="landing-hero"><div class="logo">⚡</div><h1>${APP_NAME}</h1>
      <p>Electric billing for landlords with submeters. Enter readings, send billing slips, and let tenants check their own bills on their phones.</p>
      <div class="row gap" style="justify-content:center;margin-top:16px;flex-wrap:wrap">
        <button class="btn big" style="flex:0 1 220px" onclick="renderAuth('signup')">Start free</button>
        <button class="btn big ghost" style="flex:0 1 220px" onclick="renderAuth('login')">Log in</button></div>
    </div>
    <div class="features">
      <div class="card"><div class="ic">🏢</div><h3>Your units only</h3><p class="muted">Each landlord sees only their own units, tenants and bills.</p></div>
      <div class="card"><div class="ic">🧾</div><h3>Rate from main bill</h3><p class="muted">Rate = main bill ÷ main meter kWh. Tenants pay exactly what you pay per kWh, no markup.</p></div>
      <div class="card"><div class="ic">📱</div><h3>Tenant accounts</h3><p class="muted">View-only logins so tenants can see their bill, history and slip anytime.</p></div>
      <div class="card"><div class="ic">🔔</div><h3>Notifications</h3><p class="muted">Tenants get a phone notification when a new bill is posted.</p></div>
    </div>
    <h2 class="section-title" style="text-align:center;margin-top:28px">Plans</h2>
    <div style="text-align:center"><div class="cycle">
      <button class="${landingCycle==='monthly'?'on':''}" onclick="landingCycle='monthly';renderLanding()">Monthly</button>
      <button class="${landingCycle==='yearly'?'on':''}" onclick="landingCycle='yearly';renderLanding()">Yearly · 2 months free</button></div></div>
    <div class="plans">${S.plans.map(p=>`<div class="plan ${p.code==='basic'?'pop':''}"><h3>${esc(p.name)}</h3>${priceBlock(p,landingCycle)}${planFeatures(p)}
      <button class="btn ${p.code==='basic'?'':'ghost'}" onclick="renderAuth('signup')">${p.code==='free'?'Start free':'Start free, upgrade anytime'}</button></div>`).join('')}</div>
    <p class="muted" style="text-align:center;margin-top:14px"><small>Pay by bank transfer (InstaPay / PESONet). Your plan is activated after the payment is checked.</small></p>
    <p class="credit">⚡ ${APP_NAME} · ${CREDIT}</p></main>`;
}

function renderAuth(mode='login'){
  document.body.classList.remove('has-nav');
  app.innerHTML = `<div class="login"><div class="card">
    <div class="logo">⚡</div><h1 style="text-align:center">${APP_NAME}</h1>
    <div class="tabs2"><button class="${mode==='login'?'on':''}" onclick="renderAuth('login')">Log in</button>
      <button class="${mode==='signup'?'on':''}" onclick="renderAuth('signup')">Landlord sign-up</button></div>
    ${mode==='login' ? `
    <form id="authForm" class="form">
      <label>Username<input name="u" autocomplete="username" autocapitalize="none" required></label>
      <label>Password<input name="p" type="password" autocomplete="current-password" required></label>
      <div class="err" id="authErr"></div>
      <button class="btn big" id="authBtn">Log in</button>
      <small class="muted" style="text-align:center">Tenant? Your landlord creates your login.<br>Forgot your password? Landlords: contact ${esc(SUPPORT_CONTACT)}. Tenants: ask your landlord.</small>
    </form>` : `
    <form id="authForm" class="form">
      <label>Business / property name<input name="business_name" required placeholder="e.g. Santos Apartments"></label>
      <label>Your full name<input name="full_name" required></label>
      <label>Mobile number<input name="phone" inputmode="tel" placeholder="09XX XXX XXXX"></label>
      <div class="two">
        <label>Username<input name="username" required autocapitalize="none" placeholder="3–20 letters/numbers"></label>
        <label>Password<input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
      </div>
      <div class="err" id="authErr"></div>
      <button class="btn big" id="authBtn">Create my free account</button>
      <small class="muted" style="text-align:center">Starts on the Free plan (2 units). Upgrade anytime.</small>
    </form>`}
    <button class="btn ghost full" style="margin-top:10px" onclick="renderLanding()">← Back</button>
    </div><p class="credit">${CREDIT}</p></div>`;
  const f=document.getElementById('authForm'), err=document.getElementById('authErr'), btn=document.getElementById('authBtn');
  f.onsubmit = async e=>{
    e.preventDefault(); err.textContent='';
    if(mode==='login'){
      busy(btn,true,'Logging in…');
      const { error } = await sb.auth.signInWithPassword({ email: toEmail(f.u.value.trim().toLowerCase()), password: f.p.value });
      if(error){
        const m=(error.message||'').toLowerCase();
        err.textContent = m.includes('invalid login') ? 'Wrong username or password.'
          : m.includes('not confirmed') ? 'Account not confirmed yet. Please contact support.'
          : m.includes('fetch')||m.includes('network') ? 'Cannot reach the server. Check your internet.' : error.message;
        return busy(btn,false,'Log in');
      }
      return boot();
    }
    const username=f.username.value.trim().toLowerCase();
    if(!usernameOk(username)){ err.textContent='Username: 3–20 letters, numbers, dot, dash or underscore. No spaces.'; return; }
    busy(btn,true,'Creating…');
    const { data:free } = await sb.rpc('username_available',{ u:username });
    if(free===false){ err.textContent='That username is already taken.'; return busy(btn,false,'Create my free account'); }
    const { data, error } = await sb.auth.signUp({ email:toEmail(username), password:f.password.value,
      options:{ data:{ signup_type:'landlord', username, full_name:f.full_name.value.trim(), phone:f.phone.value.trim(), business_name:f.business_name.value.trim() } } });
    if(error){ err.textContent=signUpError(error); return busy(btn,false,'Create my free account'); }
    if(!data.session){ err.textContent='Account created, but email confirmation is ON in Supabase. Turn it off (see README), then log in.'; return busy(btn,false,'Create my free account'); }
    toast('Welcome to TundraVolt! 🎉');
    history.replaceState(null,'','#units'); boot();
  };
}

async function logout(){ closeModal(); await sb.auth.signOut(); me=null; location.hash=''; renderLanding(); }

/* =====================================================================
   SHELL: top bar, menu, notifications
   ===================================================================== */
function shell(content, subtitle, navItems){
  const nav = navItems ? `<nav class="bottomnav">${navItems.map(([k,i,l,fn])=>
    `<button class="${tab===k?'active':''}" onclick="${fn||`setTab('${k}')`}"><span>${i}</span>${l}</button>`).join('')}</nav>` : '';
  return `<header class="topbar"><div class="brand"><span class="bolt">⚡</span><div><b>${APP_NAME}</b><small>${esc(subtitle)}</small></div></div>
    <div class="row gap"><button class="icon-btn" onclick="openNotifications()" aria-label="Notifications">🔔${S.unread?`<span class="dot">${S.unread>9?'9+':S.unread}</span>`:''}</button>
    <button class="icon-btn" onclick="openAccountMenu()" aria-label="Menu">☰</button></div></header>
    <main class="wrap">${content}<p class="credit">⚡ ${APP_NAME} · ${CREDIT}</p></main>${nav}`;
}

function openAccountMenu(){
  const roleName = {super_admin:'Super Admin', landlord:'Landlord', tenant:'Tenant (view only)'}[me.role];
  openModal(`<h3>👤 ${esc(me.full_name||me.username)}</h3><small class="muted">@${esc(me.username)} · ${roleName}</small>
    <form id="pwForm" class="form" style="margin-top:14px">
      <label>New password<input type="password" name="pw" minlength="6" required autocomplete="new-password"></label>
      <button class="btn">🔑 Change password</button>
    </form>
    ${me.role==='landlord'?`<button class="btn ghost" onclick="closeModal();setTab('settings')">⚙️ Business & rate settings</button>
      <button class="btn ghost" onclick="closeModal();setTab('plan')">💳 My plan</button>`:''}
    ${isStandalone()?'':'<button class="btn" onclick="installApp()">📲 Install TundraVolt app</button>'}
    ${pushConfigured()?'<button class="btn ghost" onclick="closeModal();enableNotifications()">🔔 Turn on notifications</button>':''}
    <button class="btn ghost" onclick="refreshAll()">🔄 Refresh data</button>
    <button class="btn danger" onclick="logout()">🚪 Log out</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
  document.getElementById('pwForm').onsubmit = async e=>{
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: e.target.pw.value });
    if(error) return toast(error.message,'bad');
    closeModal(); toast('Password changed ✓');
  };
}

async function openNotifications(){
  await loadNotifications();
  const list = S.notifications;
  openModal(`<div class="row between"><h3>🔔 Notifications</h3>${list.length?'<button class="btn sm ghost" onclick="clearNotifications()">Clear all</button>':''}</div>
    ${list.map(n=>`<div class="notif ${n.is_read?'':'unread'}"><b>${esc(n.title)}</b><br>${esc(n.body||'')}<br><small class="muted">${timeAgo(n.created_at)}</small></div>`).join('')
      || '<p class="muted">No notifications yet.</p>'}
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
  if(S.unread){
    await sb.from('notifications').update({ is_read:true }).eq('is_read',false);
    S.unread=0; S.notifications.forEach(n=>n.is_read=true); clearBadge();
    const dot=document.querySelector('.icon-btn .dot'); if(dot) dot.remove();
  }
}
async function clearNotifications(){
  const { error } = await sb.from('notifications').delete().eq('user_id', me.id);
  if(error) return toast(error.message,'bad');
  S.notifications=[]; closeModal(); toast('Cleared');
}

/* =====================================================================
   BILLING SLIP (landlord + tenant)
   ===================================================================== */
function slipHTML(r){
  const u=unitOf(r.unit_id)||{}, L=S.landlord||{}, mb=r.rate_source==='main_bill'?mainBillOf(r.billing_month):null;
  const row=(a,b)=>`<div class="slip-row"><span>${a}</span><span>${b}</span></div>`;
  return `<div class="slip">
    <div class="slip-head">⚡ ${esc((L.business_name||APP_NAME).toUpperCase())}<br><small>Electricity Billing Slip</small><br><small>${monthLabel(r.billing_month)}</small></div>
    ${row('Unit',esc(u.name||''))}${u.tenant_name?row('Tenant',esc(u.tenant_name)):''}${u.meter_no?row('Meter no.',esc(u.meter_no)):''}
    ${row('Billing period',monthLabel(r.billing_month,false))}${row('Date read',dateLabel(r.reading_date))}
    ${row('Previous reading',num(r.previous_reading))}${row('Current reading',num(r.current_reading))}
    ${row('kWh used',num(r.kwh))}${row('Rate / kWh',peso(r.rate))}
    <div class="slip-row slip-total"><span>AMOUNT DUE</span><span>${peso(r.amount)}</span></div>
    ${row('Status', r.is_paid?'PAID '+(r.paid_date?dateLabel(r.paid_date):''):'UNPAID')}
    ${r.notes?row('Note',esc(r.notes)):''}
    ${mb?`<div class="slip-note">Rate from main bill: ${peso(mb.total_amount)} ÷ ${num(mb.total_kwh)} kWh = ${peso(mb.rate)}/kWh (no markup).</div>`:''}
    ${L.contact_phone?`<div class="slip-note">Landlord contact: ${esc(L.contact_phone)}</div>`:''}
    <div class="slip-foot">Thank you! 🙏<br><small>Powered by ${APP_NAME} · ${CREDIT}</small></div>
  </div>`;
}
function showSlip(id){
  const r=S.readings.find(x=>x.id===id); if(!r) return;
  openModal(`<div id="printArea">${slipHTML(r)}</div>
    <button class="btn" onclick="window.print()">🖨 Print</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
}
function printSlips(list){
  if(!list.length) return toast('No bills to print.','bad');
  openModal(`<h3>🖨 ${list.length} billing slip(s)</h3><div id="printArea">${list.map(slipHTML).join('')}</div>
    <button class="btn" onclick="window.print()">🖨 Print all</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`, true);
}

/* ---------- kWh chart ---------- */
function chart(rs, title='📊 kWh used per month'){
  const data=rs.slice(0,12).reverse(); if(!data.length) return '';
  const max=Math.max(...data.map(r=>+r.kwh),1);
  return `<div class="card"><h3>${title}</h3><div class="bars">${data.map(r=>`<div class="bar">
    <span class="v">${num(r.kwh,0)}</span><div class="b" style="height:${Math.max(3,(+r.kwh)/max*100)}%"></div>
    <span class="l">${shortMonth(r.billing_month)}</span></div>`).join('')}</div></div>`;
}

/* ---------- reading card (history) ---------- */
function readingCard(r, admin){
  const u=unitOf(r.unit_id), edit=admin && landlordCanEdit();
  return `<div class="card reading">
    <div class="row between"><div><b>${monthLabel(r.billing_month)}</b>${admin&&u?` · <span class="muted">${esc(u.name)}</span>`:''}
      <br><small class="muted">Read on ${dateLabel(r.reading_date)}</small></div>${badge(r)}</div>
    <div class="meter"><span>${num(r.previous_reading)}</span> → <span>${num(r.current_reading)}</span></div>
    <div class="row between"><span class="muted">${num(r.kwh)} kWh × ${peso(r.rate)}${r.rate_source==='main_bill'?' <span class="badge info">main bill</span>':''}</span><b class="amt">${peso(r.amount)}</b></div>
    ${r.notes?`<small class="muted">📝 ${esc(r.notes)}</small>`:''}
    <div class="row gap wrapf">
      <button class="btn sm ghost" onclick="showSlip(${r.id})">🧾 Slip</button>
      ${edit?`<button class="btn sm ${r.is_paid?'ghost':'ok'}" onclick="togglePaid(${r.id})">${r.is_paid?'↩ Mark unpaid':'✅ Mark paid'}</button>
        <button class="btn sm ghost" onclick="editReading(${r.id})">✏️ Edit</button>
        <button class="btn sm danger" onclick="delReading(${r.id})">🗑 Delete</button>`:''}
    </div></div>`;
}

if(sb) sb.auth.onAuthStateChange(ev=>{ if(ev==='SIGNED_OUT' && me){ me=null; renderLanding(); } });

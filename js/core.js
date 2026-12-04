/* =====================================================================
   TUNDRAHOME — core: startup, login, sign-up, menus, notifications,
   billing slips, statements and shared helpers. Role pages are in
   landlord.js, tenant.js and admin.js.
   ===================================================================== */

/* ---------- splash ---------- */
(function splash(){
  document.getElementById('scredit').textContent = CREDIT;
  const el=document.getElementById('splash');
  setTimeout(()=>el.classList.add('out'),1300);
  setTimeout(()=>el.remove(),1700);
})();

/* ---------- logo ---------- */
function logoSVG(size=40){
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 32 L32 8 L56 32" stroke="#60a5fa" stroke-width="4"/><path d="M14 28 V56 H50 V28" stroke="#60a5fa" stroke-width="4"/>
    <path d="M26 14 L32 8 L38 14 L35 13 L32 16 L29 13 Z" fill="#fff" stroke="#fff" stroke-width="1.5"/>
    <path d="M28 30 L22 42 H28 L25 52 L33 38 H27 L30 30 Z" fill="#fbbf24" stroke="#fbbf24" stroke-width="1.5"/>
    <path d="M41 34 C41 34 36 41 36 44 A5 5 0 0 0 46 44 C46 41 41 34 41 34 Z" fill="#60a5fa" stroke="#60a5fa" stroke-width="1.5"/></svg>`;
}
const wordmark = () => `Tundra<span class="volt">Home</span>`;

/* ---------- install as app + service worker ---------- */
let installEvt=null;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); installEvt=e; });
addEventListener('appinstalled', ()=>{ installEvt=null; toast(APP_NAME+' installed ✓'); });
const swReady = ('serviceWorker' in navigator)
  ? navigator.serviceWorker.register('sw.js').then(()=>navigator.serviceWorker.ready).catch(()=>null)
  : Promise.resolve(null);
function clearBadge(){ if('clearAppBadge' in navigator) navigator.clearAppBadge().catch(()=>{}); }
addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='visible') clearBadge(); });

async function installApp(){
  closeModal();
  if(isStandalone()) return toast(APP_NAME+' is already installed ✓');
  if(installEvt){ installEvt.prompt(); const r=await installEvt.userChoice; installEvt=null; if(r.outcome!=='accepted') toast('Install cancelled','bad'); return; }
  openModal(`<h3>📲 Install ${APP_NAME}</h3>${isIOS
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
    if(!pushSupported()) return toast(isIOS?'Install the app to the Home Screen first, then open it from there.':'This browser cannot do notifications.','bad');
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
      : s==='ios-install'?'On iPhone, install the app to the Home Screen first.' : esc(text)}</small></div>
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
let authUser = null;      // Supabase auth user (provider info)
// A random ID remembered on this phone/computer (helps the Super Admin spot duplicate landlord accounts)
const DEVICE_ID = (()=>{ try{ let d=localStorage.getItem('th_device');
  if(!d){ d=(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2)); localStorage.setItem('th_device',d); }
  return d; }catch(e){ return null; } })();
const isGoogleUser = () => (authUser?.identities||[]).some(i=>i.provider==='google') || authUser?.app_metadata?.provider==='google';
const hasPassword  = () => (authUser?.identities||[]).some(i=>i.provider==='email') || (authUser?.app_metadata?.provider||'email')==='email';
let tab = 'home';
const S = { plans:FALLBACK_PLANS, settings:{}, landlord:null, units:[], bills:[], billPays:[], mainBills:[],
            tenants:[], payments:[], notifications:[], unread:0 };

const KIND = {
  electric:{ icon:'⚡', name:'Electricity', unit:'kWh', title:'ELECTRICITY BILL' },
  water:   { icon:'💧', name:'Water',       unit:'m³',  title:'WATER BILL' },
  rent:    { icon:'🏠', name:'Rent',        unit:'',    title:'RENT' },
  other:   { icon:'🧾', name:'Other',       unit:'',    title:'BILL' },
};
const KINDS = ['electric','water','rent'];
const kindOn = k => { const L=S.landlord; if(!L) return true;
  return k==='electric' ? L.enable_electric : k==='water' ? L.enable_water : k==='rent' ? L.enable_rent : true; };
const enabledKinds = () => KINDS.filter(kindOn);
const shownBills = () => S.bills.filter(b=>kindOn(b.kind));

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
const monthName  = d => { const [y,m]=d.split('-'); return new Date(+y,+m-1,1).toLocaleDateString('en-PH',{month:'long',year:'numeric'}); };
const shortMonth = d => { const [y,m]=d.split('-'); return new Date(+y,+m-1,1).toLocaleDateString('en-PH',{month:'short'}); };
const billPeriod = b => b.kind==='rent' ? monthName(b.billing_month) : monthLabel(b.billing_month);
const dateLabel  = d => d ? new Date(String(d).length===10 ? d+'T00:00:00' : d).toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric'}) : '—';
const timeAgo    = d => { const s=(Date.now()-new Date(d))/1000; if(s<60) return 'just now'; if(s<3600) return Math.floor(s/60)+' min ago';
  if(s<86400) return Math.floor(s/3600)+' h ago'; if(s<604800) return Math.floor(s/86400)+' d ago'; return dateLabel(d); };
const today      = () => { const t=new Date(); t.setMinutes(t.getMinutes()-t.getTimezoneOffset()); return t.toISOString().slice(0,10); };
const thisMonth  = () => today().slice(0,7);
const toEmail    = u => u.includes('@') ? u : `${u}@${EMAIL_DOMAIN}`;
const sum        = (rs,k) => rs.reduce((a,r)=>a+Number(r[k]||0),0);
const balanceOf  = bs => bs.filter(b=>!b.is_paid).reduce((a,b)=>a+Number(b.balance),0);
const isOverdue  = b => !b.is_paid && b.due_date && b.due_date < today();
const planOf     = code => S.plans.find(p=>p.code===code) || FALLBACK_PLANS[0];
const unitOf     = id => S.units.find(u=>u.id===id);
const mainBillOf = (kind, month) => S.mainBills.find(b=>b.utility===kind && b.billing_month===month);
const paysOf     = id => S.billPays.filter(p=>p.bill_id===id).sort((a,b)=>a.paid_on.localeCompare(b.paid_on));
const daysLeft   = ts => ts ? Math.ceil((new Date(ts) - Date.now())/86400000) : null;
const cleanErr   = m => String(m||'').replace(/^(UNIT_LIMIT|NO_MAIN_BILL):\s*/,'');
const usernameOk = u => /^[a-z0-9._-]{3,20}$/.test(u);
function statusBadge(b){
  if(b.is_paid) return `<span class="badge ok">PAID${b.paid_date?' · '+dateLabel(b.paid_date):''}</span>`;
  if(Number(b.amount_paid)>0) return `<span class="badge gold">PARTIAL · ${peso(b.balance)} left</span>`;
  if(isOverdue(b)) return `<span class="badge bad">OVERDUE</span>`;
  return `<span class="badge bad">UNPAID</span>`;
}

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
    { auth:{ persistSession:false, autoRefreshToken:false, detectSessionInUrl:false, storageKey:'th-tmp-'+Date.now() } });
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
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">${logoSVG(72)}</div>
      <h2>No internet</h2><p class="muted">${APP_NAME} needs internet to load your bills. Check your Wi-Fi or data, then try again.</p>
      <button class="btn big" onclick="location.reload()">🔄 Try again</button></div></div>`;
    return;
  }
  if(!configured){
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">${logoSVG(72)}</div>
      <h2>Almost ready!</h2><p class="muted">Open <b>js/config.js</b> and paste your Supabase URL and anon key (see README).</p></div></div>`;
    return;
  }
  loadPlans();
  const qs=new URLSearchParams(location.search + '&' + location.hash.replace(/^#/,''));
  if(qs.get('error_description')){ toast('Sign-in: '+qs.get('error_description').replace(/\+/g,' '),'bad'); history.replaceState(null,'',location.pathname); }
  const { data:{ session } } = await sb.auth.getSession();
  if(!session) return renderLanding();
  authUser = session.user;
  if(/access_token|refresh_token|code=/.test(location.hash+location.search)) history.replaceState(null,'',location.pathname);
  const { data:prof, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if(error || !prof){
    app.innerHTML = `<div class="login"><div class="card" style="text-align:center"><div class="logo">${logoSVG(72)}</div><h2>Account problem</h2>
      <p class="muted">${esc(error?.message || 'No profile found for this login. Was supabase.sql run in Supabase?')}</p>
      <button class="btn" onclick="logout()">Back to login</button></div></div>`;
    return;
  }
  me = prof;
  if(me.role==='landlord' && DEVICE_ID) sb.rpc('record_device',{ p_device:DEVICE_ID, p_agent:navigator.userAgent }).then(()=>{});
  const h = location.hash.replace('#','');
  tab = me.role==='super_admin' ? (['home','payments','landlords','promos','settings'].includes(h)?h:'home')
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
let landingCycle = 'monthly', welcome = null, welcomeLoaded = false;
async function loadWelcome(){
  if(welcomeLoaded) return; welcomeLoaded=true;
  const { data } = await sb.rpc('welcome_offer');
  welcome = Array.isArray(data) ? data[0] : data;
  if(welcome && document.querySelector('.plans') && !me) renderLanding();
}
function discPrice(base, final, cycle, tag, note){
  return `<div class="disc-tag">🎁 ${tag}</div>
    <div class="was">${peso(base).replace('.00','')}</div>
    <div class="price">${peso(final)}<span> ${cycle==='yearly'?'/year':'/month'}</span></div>
    <small class="ok">${note}</small>`;
}
function welcomePrice(p, cycle){
  if(!welcome || !Number(p.price_monthly)) return priceBlock(p,cycle);
  const base=Number(cycle==='yearly'?p.price_yearly:p.price_monthly);
  const off=Math.min(base, welcome.kind==='percent'? Math.round(base*welcome.value)/100 : Number(welcome.value));
  return discPrice(base, base-off, cycle, (welcome.kind==='percent'?Number(welcome.value)+'% OFF':peso(welcome.value)+' OFF'), 'New landlords · first payment');
}
function priceBlock(p, cycle){
  if(!Number(p.price_monthly)) return `<div class="price">₱0<span> forever</span></div>`;
  return cycle==='yearly'
    ? `<div class="price">${peso(p.price_yearly).replace('.00','')}<span> /year</span></div><small class="ok">2 months free · ${peso(p.price_yearly/12)}/mo</small>`
    : `<div class="price">${peso(p.price_monthly).replace('.00','')}<span> /month</span></div>`;
}
function planFeatures(p){
  return `<ul><li>Up to <b>${p.unit_limit}</b> units</li><li>Rent, water &amp; electricity bills</li><li>Due dates &amp; partial payments</li>
    <li>Tenant view-only accounts</li><li>Billing slips &amp; statements</li><li>Fair rate from your main bill</li>${p.code!=='free'?'<li>Priority help</li>':''}</ul>`;
}
function renderLanding(){
  document.body.classList.remove('has-nav');
  app.innerHTML = `<main class="wrap">
    <div class="landing-hero"><div class="logo">${logoSVG(96)}</div><h1>${wordmark()}</h1>
      <p>Rent, water and electric billing for landlords. Enter meter readings, track due dates and partial payments, and let tenants check their own bills on their phones.</p>
      <div class="row gap" style="justify-content:center;margin-top:16px;flex-wrap:wrap">
        <button class="btn big" style="flex:0 1 220px" onclick="renderAuth('signup')">Start free</button>
        <button class="btn big ghost" style="flex:0 1 220px" onclick="renderAuth('login')">Log in</button></div>
    </div>
    <div class="features">
      <div class="card"><div class="ic">🏠⚡💧</div><h3>All bills in one place</h3><p class="muted">Rent, electricity and water. Turn on only what you use.</p></div>
      <div class="card"><div class="ic">📅</div><h3>Due dates &amp; partial payments</h3><p class="muted">Each bill has its own due date. Record full or partial payments, and balances stay visible until paid.</p></div>
      <div class="card"><div class="ic">🧾</div><h3>Patas na singil</h3><p class="muted">Rate from your main electric or water bill. Tenants pay exactly what you pay per kWh or m³, no markup.</p></div>
      <div class="card"><div class="ic">📱</div><h3>Tenant accounts</h3><p class="muted">View-only logins. Tenants see their bills, balances and due dates, and get notified.</p></div>
    </div>
    <h2 class="section-title" style="text-align:center;margin-top:28px">Plans</h2>
    <div style="text-align:center"><div class="cycle">
      <button class="${landingCycle==='monthly'?'on':''}" onclick="landingCycle='monthly';renderLanding()">Monthly</button>
      <button class="${landingCycle==='yearly'?'on':''}" onclick="landingCycle='yearly';renderLanding()">Yearly · 2 months free</button></div></div>
    <div class="plans">${S.plans.map(p=>`<div class="plan ${p.code==='basic'?'pop':''}"><h3>${esc(p.name)}</h3>${welcomePrice(p,landingCycle)}${planFeatures(p)}
      <button class="btn ${p.code==='basic'?'':'ghost'}" onclick="renderAuth('signup')">${p.code==='free'?'Start free':'Start free, upgrade anytime'}</button></div>`).join('')}</div>
    <p class="muted" style="text-align:center;margin-top:14px"><small>Every feature is on every plan. Plans differ only in the number of units.</small></p>
    <p class="credit">${APP_NAME} · ${CREDIT}</p></main>`;
  loadWelcome();
}

const GOOGLE_SVG = `<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
async function googleSignIn(){
  const { error } = await sb.auth.signInWithOAuth({ provider:'google',
    options:{ redirectTo: location.origin + location.pathname, queryParams:{ prompt:'select_account' } } });
  if(error) toast('Google sign-in is not available yet: '+error.message,'bad');
}
function renderAuth(mode='login'){
  document.body.classList.remove('has-nav');
  const gbtn = label => `<button type="button" class="btn big google-btn full" onclick="googleSignIn()">${GOOGLE_SVG}<span>${label}</span></button>`;
  app.innerHTML = `<div class="login"><div class="card">
    <div class="logo">${logoSVG(80)}</div><h1 style="text-align:center">${wordmark()}</h1>
    <div class="tabs2"><button class="${mode==='login'?'on':''}" onclick="renderAuth('login')">Log in</button>
      <button class="${mode==='signup'?'on':''}" onclick="renderAuth('signup')">Landlord sign-up</button></div>
    ${mode==='login' ? `
    ${gbtn('Landlords: continue with Google')}
    <div class="or"><span>or log in with username</span></div>
    <form id="authForm" class="form">
      <label>Username<input name="u" autocomplete="username" autocapitalize="none" required></label>
      <label>Password<input name="p" type="password" autocomplete="current-password" required></label>
      <div class="err" id="authErr"></div>
      <button class="btn big ghost" id="authBtn">Log in</button>
      <small class="muted" style="text-align:center">Tenants: use the username and password from your landlord.<br>Forgot your password? Tenants: ask your landlord. Landlords with a username: contact ${esc(SUPPORT_CONTACT)}.</small>
    </form>` : `
    <div class="form">
      <p class="muted" style="margin:0;text-align:center">Create your landlord account with your Google account. It's free and takes a minute: no password to remember.</p>
      ${gbtn('Sign up with Google')}
      <small class="muted" style="text-align:center">Starts on the Free plan (2 units, all features). After signing in, you'll enter your business name, mobile number and what you bill for.<br><br>One Google account = one landlord account.</small>
      <small class="muted" style="text-align:center">Tenant? You don't sign up here. Your landlord creates your login.</small>
    </div>`}
    <button class="btn ghost full" style="margin-top:10px" onclick="renderLanding()">← Back</button>
    </div><p class="credit">${CREDIT}</p></div>`;
  if(mode!=='login') return;
  const f=document.getElementById('authForm'), err=document.getElementById('authErr'), btn=document.getElementById('authBtn');
  f.onsubmit = async e=>{
    e.preventDefault(); err.textContent='';
    busy(btn,true,'Logging in…');
    const { error } = await sb.auth.signInWithPassword({ email: toEmail(f.u.value.trim().toLowerCase()), password: f.p.value });
    if(error){
      const m=(error.message||'').toLowerCase();
      err.textContent = m.includes('invalid login') ? 'Wrong username or password.'
        : m.includes('not confirmed') ? 'Account not confirmed yet. Please contact support.'
        : m.includes('fetch')||m.includes('network') ? 'Cannot reach the server. Check your internet.' : error.message;
      return busy(btn,false,'Log in');
    }
    boot();
  };
}

async function linkGoogle(){
  const { error } = await sb.auth.linkIdentity({ provider:'google', options:{ redirectTo: location.origin + location.pathname } });
  if(error) toast(/manual linking/i.test(error.message)?'Linking Google is not turned on yet. Please contact support.':error.message,'bad');
}
async function logout(){ closeModal(); await sb.auth.signOut(); me=null; location.hash=''; renderLanding(); }

/* =====================================================================
   SHELL: top bar, menu, notifications
   ===================================================================== */
function shell(content, subtitle, navItems){
  const nav = navItems ? `<nav class="bottomnav">${navItems.map(([k,i,l,fn])=>
    `<button class="${tab===k?'active':''}" onclick="${fn||`setTab('${k}')`}"><span>${i}</span>${l}</button>`).join('')}</nav>` : '';
  return `<header class="topbar"><div class="brand">${logoSVG(36)}<div><b>${wordmark()}</b><small>${esc(subtitle)}</small></div></div>
    <div class="row gap"><button class="icon-btn" onclick="openNotifications()" aria-label="Notifications">🔔${S.unread?`<span class="dot">${S.unread>9?'9+':S.unread}</span>`:''}</button>
    <button class="icon-btn" onclick="openAccountMenu()" aria-label="Menu">☰</button></div></header>
    <main class="wrap">${content}<p class="credit">${APP_NAME} · ${CREDIT}</p></main>${nav}`;
}

function openAccountMenu(){
  const roleName = {super_admin:'Super Admin', landlord:'Landlord', tenant:'Tenant (view only)'}[me.role];
  openModal(`<h3>👤 ${esc(me.full_name||me.username)}</h3><small class="muted">@${esc(me.username)} · ${roleName}</small>
    ${authUser?.email&&isGoogleUser()?`<p class="muted" style="margin:8px 0 0">${GOOGLE_SVG} Signed in with Google · ${esc(authUser.email)}</p>`:''}
    ${hasPassword()?`<form id="pwForm" class="form" style="margin-top:14px">
      <label>New password<input type="password" name="pw" minlength="6" required autocomplete="new-password"></label>
      <button class="btn">🔑 Change password</button>
    </form>`:''}
    ${me.role==='landlord'&&!isGoogleUser()?`<button class="btn ghost" onclick="linkGoogle()">${GOOGLE_SVG} Link my Google account</button>`:''}
    ${me.role==='landlord'?`<button class="btn ghost" onclick="closeModal();setTab('settings')">⚙️ Billing &amp; business settings</button>
      <button class="btn ghost" onclick="closeModal();setTab('plan')">💳 My plan</button>`:''}
    ${isStandalone()?'':`<button class="btn" onclick="installApp()">📲 Install ${APP_NAME} app</button>`}
    ${pushConfigured()?'<button class="btn ghost" onclick="closeModal();enableNotifications()">🔔 Turn on notifications</button>':''}
    <button class="btn ghost" onclick="refreshAll()">🔄 Refresh data</button>
    <button class="btn danger" onclick="logout()">🚪 Log out</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
  const pw=document.getElementById('pwForm'); if(pw) pw.onsubmit = async e=>{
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
   BILLING SLIP + STATEMENT OF ACCOUNT (landlord + tenant)
   ===================================================================== */
const srow=(a,b)=>`<div class="slip-row"><span>${a}</span><span>${b}</span></div>`;
function slipHead(title, sub){
  const L=S.landlord||{};
  return `<div class="slip-head">${esc((L.business_name||APP_NAME).toUpperCase())}<br><small>${title}</small>${sub?`<br><small>${sub}</small>`:''}</div>`;
}
function slipFoot(){
  const L=S.landlord||{};
  return `${L.contact_phone?`<div class="slip-note">Landlord contact: ${esc(L.contact_phone)}</div>`:''}
    <div class="slip-foot">Thank you!<br><small>Powered by ${APP_NAME} · ${CREDIT}</small></div>`;
}
function slipHTML(b){
  const u=unitOf(b.unit_id)||{}, K=KIND[b.kind]||KIND.other, metered=b.current_reading!==null && b.current_reading!==undefined;
  const mb = b.rate_source==='main_bill' ? mainBillOf(b.kind, b.billing_month) : null;
  const pays = paysOf(b.id);
  return `<div class="slip">
    ${slipHead(K.title, billPeriod(b))}
    ${srow('Unit',esc(u.name||''))}${u.tenant_name?srow('Tenant',esc(u.tenant_name)):''}
    ${metered?`${(b.kind==='electric'?u.meter_no:u.water_meter_no)?srow('Meter no.',esc(b.kind==='electric'?u.meter_no:u.water_meter_no)):''}
      ${srow('Billing period',monthLabel(b.billing_month,false))}${srow('Date read',dateLabel(b.reading_date))}
      ${srow('Previous reading',num(b.previous_reading))}${srow('Current reading',num(b.current_reading))}
      ${srow(K.unit+' used',num(b.usage))}${srow('Rate / '+K.unit,peso(b.rate))}`
    : srow(b.kind==='rent'?'Rent for':'Period', b.kind==='rent'?monthName(b.billing_month):monthLabel(b.billing_month,false))}
    <div class="slip-row slip-total"><span>AMOUNT</span><span>${peso(b.amount)}</span></div>
    ${pays.map(p=>srow('Paid '+dateLabel(p.paid_on)+(p.method?' · '+esc(p.method):''),'− '+peso(p.amount))).join('')}
    ${srow('<b>BALANCE</b>','<b>'+peso(Math.max(0,b.balance))+'</b>')}
    ${srow('Due date', dateLabel(b.due_date))}
    ${srow('Status', b.is_paid?'PAID':(Number(b.amount_paid)>0?'PARTIALLY PAID':(isOverdue(b)?'OVERDUE':'UNPAID')))}
    ${b.notes?srow('Note',esc(b.notes)):''}
    ${mb?`<div class="slip-note">Rate from main bill: ${peso(mb.total_amount)} ÷ ${num(mb.total_kwh)} ${K.unit} = ${peso(mb.rate)}/${K.unit} (no markup).</div>`:''}
    ${slipFoot()}
  </div>`;
}
function showSlip(id){
  const b=S.bills.find(x=>x.id===id); if(!b) return;
  openModal(`<div id="printArea">${slipHTML(b)}</div>
    <button class="btn" onclick="window.print()">🖨 Print</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
}
function printSlips(list){
  if(!list.length) return toast('No bills to print.','bad');
  openModal(`<h3>🖨 ${list.length} billing slip(s)</h3><div id="printArea">${list.map(slipHTML).join('')}</div>
    <button class="btn" onclick="window.print()">🖨 Print all</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`, true);
}
function statementHTML(unitId){
  const u=unitOf(unitId)||{};
  const open=shownBills().filter(b=>b.unit_id===unitId && !b.is_paid).sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||''));
  const total=open.reduce((a,b)=>a+Number(b.balance),0);
  return `<div class="slip">
    ${slipHead('STATEMENT OF ACCOUNT', 'As of '+dateLabel(today()))}
    ${srow('Unit',esc(u.name||''))}${u.tenant_name?srow('Tenant',esc(u.tenant_name)):''}
    <div style="border-top:2px dashed #999;margin:8px 0 4px"></div>
    ${open.map(b=>srow(`${KIND[b.kind].name} · ${b.kind==='rent'?monthName(b.billing_month):monthLabel(b.billing_month,false)}<br><small>Due ${dateLabel(b.due_date)}${isOverdue(b)?' · OVERDUE':''}${Number(b.amount_paid)>0?' · paid '+peso(b.amount_paid)+' of '+peso(b.amount):''}</small>`, peso(b.balance))).join('')
      || '<div class="slip-row"><span>No unpaid bills. 🎉</span></div>'}
    <div class="slip-row slip-total"><span>TOTAL BALANCE</span><span>${peso(total)}</span></div>
    ${slipFoot()}
  </div>`;
}
function showStatement(unitId){
  openModal(`<div id="printArea">${statementHTML(unitId)}</div>
    <button class="btn" onclick="window.print()">🖨 Print</button>
    <button class="btn ghost" onclick="closeModal()">Close</button>`);
}

/* ---------- usage chart (electricity kWh / water m³) ---------- */
function chart(bills, kind){
  const data=bills.filter(b=>b.kind===kind && b.current_reading!==null).sort((a,b)=>b.billing_month.localeCompare(a.billing_month)).slice(0,12).reverse();
  if(data.length<2) return '';
  const max=Math.max(...data.map(r=>+r.usage),1), K=KIND[kind];
  return `<div class="card"><h3>${K.icon} ${K.name} used per month (${K.unit})</h3><div class="bars">${data.map(r=>`<div class="bar">
    <span class="v">${num(r.usage,0)}</span><div class="b" style="height:${Math.max(3,(+r.usage)/max*100)}%"></div>
    <span class="l">${shortMonth(r.billing_month)}</span></div>`).join('')}</div></div>`;
}

/* ---------- bill card ---------- */
function billCard(b, admin){
  const u=unitOf(b.unit_id), K=KIND[b.kind]||KIND.other, edit=admin && landlordCanEdit();
  const metered=b.current_reading!==null && b.current_reading!==undefined, pays=paysOf(b.id);
  return `<div class="card">
    <div class="row between gap"><div class="grow"><span class="kind">${K.icon} ${K.name}</span>${admin&&u?` · <span class="muted">${esc(u.name)}</span>`:''}
      <br><small class="muted">${billPeriod(b)} · Due <b class="${isOverdue(b)?'bad':''}">${dateLabel(b.due_date)}</b></small></div>${statusBadge(b)}</div>
    ${metered?`<div class="meter"><span>${num(b.previous_reading)}</span> → <span>${num(b.current_reading)}</span></div>
      <div class="row between"><span class="muted">${num(b.usage)} ${K.unit} × ${peso(b.rate)}${b.rate_source==='main_bill'?' <span class="badge info">main bill</span>':''}</span><b class="amt">${peso(b.amount)}</b></div>`
      : `<div class="row between" style="margin-top:10px"><span class="muted">${b.kind==='water'?'Fixed monthly water':'Monthly rent'}</span><b class="amt">${peso(b.amount)}</b></div>`}
    ${pays.length?`<div style="margin-top:8px">${pays.map(p=>`<div class="pay-row"><span>💵 ${peso(p.amount)} · ${dateLabel(p.paid_on)}${p.method?' · '+esc(p.method):''}${p.notes?' · '+esc(p.notes):''}</span>
      ${edit?`<button class="xbtn" onclick="delPayment(${p.id})" aria-label="Remove payment">✖</button>`:''}</div>`).join('')}
      ${!b.is_paid?`<div class="pay-row"><span>Balance</span><b class="bad">${peso(b.balance)}</b></div>`:''}</div>`:''}
    ${b.notes?`<small class="muted">📝 ${esc(b.notes)}</small>`:''}
    <div class="row gap wrapf" style="margin-top:10px">
      <button class="btn sm ghost" onclick="showSlip(${b.id})">🧾 Slip</button>
      ${edit?`${!b.is_paid?`<button class="btn sm ok" onclick="recordPayment(${b.id})">💵 Payment</button>`:''}
        <button class="btn sm ghost" onclick="editBill(${b.id})">✏️ Edit</button>
        <button class="btn sm danger" onclick="delBill(${b.id})">🗑</button>`:''}
    </div></div>`;
}

if(sb) sb.auth.onAuthStateChange(ev=>{ if(ev==='SIGNED_OUT' && me){ me=null; renderLanding(); } });

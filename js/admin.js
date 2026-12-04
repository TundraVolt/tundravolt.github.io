/* =====================================================================
   TUNDRAHOME — SUPER ADMIN pages
   Overview · Payments · Landlords · Settings
   ===================================================================== */
const A = { landlords:[], payments:[], discounts:[], dups:[], q:'', filter:'all' };

async function loadAdmin(){
  const [o,p,d,dp] = await Promise.all([
    sb.rpc('admin_overview'),
    sb.from('payments').select('*').order('created_at',{ascending:false}).limit(500),
    sb.from('discounts').select('*').order('created_at',{ascending:false}),
    sb.rpc('admin_duplicates')
  ]);
  A.dups=dp.data||[];
  A.discounts=d.data||[];
  if(o.error) toast('Load error: '+o.error.message,'bad');
  if(p.error) toast('Load error: '+p.error.message,'bad');
  A.landlords=o.data||[]; A.payments=p.data||[];
}
const dupsOf = id => A.dups.filter(d=>d.landlord_id===id);
function dupWarn(id){
  const ds=dupsOf(id); if(!ds.length) return '';
  return `<div class="banner warn" style="margin:10px 0 0"><div><b>⚠️ Possible duplicate account</b><br>
    ${ds.map(d=>`<small>${esc(lName(d.other_id))}: ${esc(d.reasons)}</small>`).join('<br>')}</div></div>`;
}
const lName = id => A.landlords.find(l=>l.landlord_id===id)?.business_name || ('Landlord #'+id);
const lStatus = l => l.is_disabled ? ['SUSPENDED','bad'] : !l.active ? ['EXPIRED','bad'] : l.plan==='free' ? ['FREE','muted'] : ['ACTIVE','ok'];

function renderAdmin(){
  const pending=A.payments.filter(p=>p.status==='pending').length;
  const views={ home:viewAHome, payments:viewAPayments, landlords:viewALandlords, promos:viewAPromos, settings:viewASettings };
  const nav=[['home','📊','Overview'],['payments','💸',pending?`Payments (${pending})`:'Payments'],['landlords','🏢','Landlords'],['promos','🎁','Discounts'],['settings','⚙️','Settings']];
  app.innerHTML = shell((views[tab]||viewAHome)(), 'Super Admin · '+(me.full_name||me.username), nav);
  if(tab==='landlords') drawLandlordList();
  if(tab==='settings') bindASettings();
}

/* ---------- OVERVIEW ---------- */
function viewAHome(){
  const ls=A.landlords, approved=A.payments.filter(p=>p.status==='approved'), pend=A.payments.filter(p=>p.status==='pending');
  const ym=thisMonth(), monthRev=sum(approved.filter(p=>(p.reviewed_at||p.created_at).slice(0,7)===ym),'amount');
  const paidActive=ls.filter(l=>l.plan!=='free'&&l.active), expired=ls.filter(l=>l.plan!=='free'&&!l.active&&!l.is_disabled);
  const soon=ls.filter(l=>l.plan!=='free'&&l.active&&daysLeft(l.expires_at)<=7).sort((a,b)=>new Date(a.expires_at)-new Date(b.expires_at));
  const byPlan=S.plans.map(p=>[p, ls.filter(l=>l.plan===p.code).length]);
  return `
    ${pend.length?`<div class="banner warn"><div><b>💸 ${pend.length} bank transfer${pend.length>1?'s':''} to check</b></div><button class="btn sm" onclick="setTab('payments')">Review</button></div>`:''}
    <div class="card hero"><small class="muted">Revenue this month (approved)</small><div class="big">${peso(monthRev)}</div>
      <small class="muted">All time: <b>${peso(sum(approved,'amount'))}</b> · ${approved.length} payment(s)</small></div>
    <div class="stats four">
      <div><small>Landlords</small><b>${ls.length}</b></div><div><small>Paid & active</small><b class="ok">${paidActive.length}</b></div>
      <div><small>Expired</small><b class="bad">${expired.length}</b></div><div><small>Units managed</small><b>${sum(ls,'units')}</b></div></div>
    <div class="card"><h3>📦 By plan</h3>${byPlan.map(([p,n])=>`<div class="list-item"><span>${esc(p.name)} <small class="muted">(${p.unit_limit} units)</small></span><b>${n}</b></div>`).join('')}
      <div class="list-item"><span class="muted">Tenant logins</span><b>${sum(ls,'tenants')}</b></div>
      <div class="list-item"><span class="muted">Bills recorded</span><b>${sum(ls,'readings')}</b></div>
      <div class="list-item"><span class="muted">⚠️ Possible duplicate accounts</span><b class="${A.dups.length?'bad':''}">${new Set(A.dups.map(d=>d.landlord_id)).size}</b></div></div>
    ${soon.length?`<div class="card"><h3>⏰ Ending within 7 days</h3>${soon.map(l=>`<div class="list-item"><div><b>${esc(l.business_name)}</b><br><small class="muted">@${esc(l.owner_username||'')} · ${esc(planOf(l.plan).name)}</small></div><small>${dateLabel(l.expires_at)}</small></div>`).join('')}</div>`:''}
    <div class="card"><h3>🆕 Newest sign-ups</h3>${ls.slice(0,6).map(l=>`<div class="list-item"><div><b>${esc(l.business_name)}</b><br><small class="muted">@${esc(l.owner_username||'')} · ${esc(l.contact_phone||'')}</small></div><small class="muted">${dateLabel(l.created_at)}</small></div>`).join('') || '<p class="muted">No landlords yet.</p>'}</div>`;
}

/* ---------- PAYMENTS ---------- */
function viewAPayments(){
  const pend=A.payments.filter(p=>p.status==='pending'), done=A.payments.filter(p=>p.status!=='pending');
  return `<h3 class="section-title">⏳ Waiting for approval (${pend.length})</h3>
    ${pend.map(p=>`<div class="card"><div class="row between gap"><div><b>${esc(lName(p.landlord_id))}</b><br>
        <small class="muted">${esc(planOf(p.plan).name)} · ${p.billing_cycle} · sent ${timeAgo(p.created_at)}</small></div><b class="amt">${peso(p.amount)}</b></div>
      ${Number(p.discount_amount)>0?`<div class="list-item"><span class="muted">Price ${peso(p.base_amount)} · 🎁 ${esc(p.discount_label||'Discount')}</span><span class="ok">− ${peso(p.discount_amount)}</span></div>`:''}
      <div class="list-item"><span class="muted">Reference no.</span><b style="font-family:ui-monospace,monospace">${esc(p.ref_no)}</b></div>
      <div class="list-item"><span class="muted">Sender</span><span>${esc(p.sender_name||'—')} ${p.sender_number?'· from '+esc(p.sender_number):''}</span></div>
      ${dupsOf(p.landlord_id).length?dupWarn(p.landlord_id).replace('Possible duplicate account', 'Possible duplicate account'+(A.discounts.find(x=>x.id===p.discount_id)?.new_users_only?' · this payment uses the NEW-LANDLORD discount':'')):''}
      <small class="muted">Check your bank app for this reference number and amount before approving.</small>
      <div class="row gap" style="margin-top:10px"><button class="btn ok big" onclick="approvePay(${p.id})">✅ Approve</button><button class="btn danger" onclick="rejectPay(${p.id})">❌ Reject</button></div></div>`).join('')
      || '<div class="card muted">Nothing to check. 🎉</div>'}
    <h3 class="section-title">🧾 History</h3>
    <div class="card scroll-x"><table class="tbl"><tr><th>Date</th><th>Landlord</th><th>Plan</th><th>Amount</th><th>Ref</th><th>Status</th></tr>
      ${done.map(p=>`<tr><td>${dateLabel(p.created_at)}</td><td>${esc(lName(p.landlord_id))}</td><td>${esc(planOf(p.plan).name)} ${p.billing_cycle==='yearly'?'(yr)':'(mo)'}</td>
        <td>${peso(p.amount)}${Number(p.discount_amount)>0?`<br><small class="ok">🎁 −${peso(p.discount_amount)}</small>`:''}</td><td>${esc(p.ref_no)}</td><td><span class="badge ${p.status==='approved'?'ok':'bad'}">${p.status.toUpperCase()}</span>${p.admin_note?`<br><small class="muted">${esc(p.admin_note)}</small>`:''}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">None yet.</td></tr>'}</table></div>`;
}
async function approvePay(id){
  const p=A.payments.find(x=>x.id===id);
  if(!confirm(`Approve ${peso(p.amount)} from ${lName(p.landlord_id)}?\n\nThis activates ${planOf(p.plan).name} for 1 ${p.billing_cycle==='yearly'?'year':'month'}.`)) return;
  const { error } = await sb.rpc('approve_payment',{ p_id:id });
  if(error) return toast(error.message,'bad');
  toast('Approved ✓ Plan activated'); await loadAdmin(); render();
}
function rejectPay(id){
  openModal(`<h3>❌ Reject payment</h3><form id="rjF" class="form">
      <label>Reason (the landlord will see this)<input name="note" placeholder="e.g. Reference number not found in my bank"></label>
      <button class="btn danger">Reject</button></form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  document.getElementById('rjF').onsubmit = async e=>{
    e.preventDefault();
    const { error } = await sb.rpc('reject_payment',{ p_id:id, p_note:e.target.note.value });
    if(error) return toast(error.message,'bad');
    closeModal(); toast('Rejected'); await loadAdmin(); render();
  };
}

/* ---------- LANDLORDS ---------- */
function viewALandlords(){
  return `<div class="card"><div class="two">
      <input placeholder="🔍 Search name, username, phone" value="${esc(A.q)}" oninput="A.q=this.value;drawLandlordList()">
      <select onchange="A.filter=this.value;drawLandlordList()">
        ${[['all','All'],['paid','Paid & active'],['free','Free'],['expired','Expired'],['suspended','Suspended'],['dups','⚠️ Possible duplicates']].map(([k,l])=>`<option value="${k}" ${A.filter===k?'selected':''}>${l}</option>`).join('')}
      </select></div></div><div id="llist"></div>`;
}
function drawLandlordList(){
  const box=document.getElementById('llist'); if(!box) return;
  const q=A.q.trim().toLowerCase();
  const list=A.landlords.filter(l=>{
    const f = A.filter==='all' || (A.filter==='paid'&&l.plan!=='free'&&l.active) || (A.filter==='free'&&l.plan==='free')
      || (A.filter==='expired'&&l.plan!=='free'&&!l.active&&!l.is_disabled) || (A.filter==='suspended'&&l.is_disabled) || (A.filter==='dups'&&dupsOf(l.landlord_id).length);
    return f && (!q || [l.business_name,l.owner_username,l.owner_name,l.contact_phone,l.owner_email].some(x=>String(x||'').toLowerCase().includes(q)));
  });
  box.innerHTML = list.map(l=>{
    const [st,cls]=lStatus(l), pl=planOf(l.plan);
    return `<div class="card"><div class="row between gap"><div class="grow"><h3>${esc(l.business_name)}</h3>
        <small class="muted">${esc(l.owner_name||'')} · @${esc(l.owner_username||'')}${l.contact_phone?' · '+esc(l.contact_phone):''}${l.owner_email?'<br>'+esc(l.owner_email):''}${l.setup_done===false?' · <span class="bad">setup not finished</span>':''}</small></div>
        <span class="badge ${cls}">${st}</span></div>
      ${dupWarn(l.landlord_id)}
      <div class="stats four"><div><small>Plan</small><b>${esc(pl.name)}</b><small>${l.plan!=='free'?l.billing_cycle:''}</small></div>
        <div><small>Expires</small><b>${l.plan==='free'?'—':dateLabel(l.expires_at)}</b></div>
        <div><small>Units</small><b>${l.units} / ${pl.unit_limit}</b></div><div><small>Tenants · Bills</small><b>${l.tenants} · ${l.readings}</b></div></div>
      <div class="row gap wrapf"><button class="btn sm" onclick="manageLandlord(${l.landlord_id})">⚙️ Manage plan</button>
        <small class="muted">Joined ${dateLabel(l.created_at)}</small></div></div>`;
  }).join('') || '<div class="card muted">No landlords found.</div>';
}
function manageLandlord(id){
  const l=A.landlords.find(x=>x.landlord_id===id);
  const exp = l.expires_at ? new Date(new Date(l.expires_at).getTime()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10) : '';
  openModal(`<h3>⚙️ ${esc(l.business_name)}</h3><small class="muted">@${esc(l.owner_username||'')}</small>
    <form id="mgF" class="form" style="margin-top:12px">
      <div class="two"><label>Plan<select name="plan">${S.plans.map(p=>`<option value="${p.code}" ${p.code===l.plan?'selected':''}>${esc(p.name)} (${p.unit_limit} units)</option>`).join('')}</select></label>
        <label>Cycle<select name="cycle"><option value="monthly" ${l.billing_cycle==='monthly'?'selected':''}>Monthly</option><option value="yearly" ${l.billing_cycle==='yearly'?'selected':''}>Yearly</option></select></label></div>
      <label>Expiry date (paid plans)<input type="date" name="exp" value="${exp}"></label>
      <div class="row gap wrapf"><button type="button" class="btn sm ghost" onclick="addTime(30)">+30 days</button><button type="button" class="btn sm ghost" onclick="addTime(7)">+7 days (trial)</button><button type="button" class="btn sm ghost" onclick="addTime(365)">+1 year</button></div>
      <label class="check"><input type="checkbox" name="dis" ${l.is_disabled?'checked':''}> Suspend this account (view only)</label>
      <small class="muted">Use this for free trials or corrections. For bank transfers, use Approve in Payments instead.</small>
      <button class="btn">💾 Save</button>
    </form>
    <button class="btn ghost" onclick="discountForm(${id})">🎁 Give a discount</button>
    <button class="btn danger" onclick="deleteLandlord(${id})">🗑 Delete landlord</button>
    <button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  const f=document.getElementById('mgF');
  window.addTime = days => {
    const base = f.exp.value && new Date(f.exp.value) > new Date() ? new Date(f.exp.value+'T00:00:00') : new Date();
    base.setDate(base.getDate()+days); base.setMinutes(base.getMinutes()-base.getTimezoneOffset());
    f.exp.value = base.toISOString().slice(0,10);
    if(f.plan.value==='free') f.plan.value='basic';
  };
  f.onsubmit = async e=>{
    e.preventDefault();
    if(f.plan.value!=='free' && !f.exp.value) return toast('Paid plans need an expiry date.','bad');
    const expires = f.plan.value==='free' ? null : new Date(f.exp.value+'T23:59:59+08:00').toISOString();
    const { error } = await sb.rpc('admin_set_subscription',{ p_lid:id, p_plan:f.plan.value, p_cycle:f.cycle.value, p_expires:expires, p_disabled:f.dis.checked });
    if(error) return toast(error.message,'bad');
    closeModal(); toast('Saved ✓'); await loadAdmin(); render();
  };
}

function deleteLandlord(id){
  const l=A.landlords.find(x=>x.landlord_id===id);
  openModal(`<h3>🗑 Delete ${esc(l.business_name)}?</h3>
    <div class="banner lock"><div>This permanently deletes:<br>
      <small>• the landlord login <b>@${esc(l.owner_username||'')}</b><br>
      • ${l.units} unit(s), ${l.readings} bill(s), main bills and payment records<br>
      • ${l.tenants} tenant login(s)</small><br><b>This cannot be undone.</b></div></div>
    <form id="delF" class="form">
      <label><span>Type <b>DELETE</b> to confirm</span><input name="c" autocomplete="off" autocapitalize="characters"></label>
      <button class="btn danger" id="delBtn">🗑 Delete permanently</button>
    </form><button class="btn ghost" onclick="manageLandlord(${id})">Cancel</button>`);
  document.getElementById('delF').onsubmit = async e=>{
    e.preventDefault();
    if(e.target.c.value.trim().toUpperCase()!=='DELETE') return toast('Type DELETE to confirm.','bad');
    const btn=document.getElementById('delBtn'); busy(btn,true,'Deleting…');
    const { error } = await sb.rpc('admin_delete_landlord',{ p_lid:id });
    if(error){ busy(btn,false,'🗑 Delete permanently'); return toast(error.message,'bad'); }
    closeModal(); toast('Landlord deleted'); await loadAdmin(); render();
  };
}

/* ---------- DISCOUNTS ---------- */
const dText = d => d.kind==='percent' ? `${Number(d.value)}% off` : `${peso(d.value)} off`;
function dStatus(d){
  const t=today();
  if(!d.is_active) return ['OFF','muted'];
  if(d.valid_until && d.valid_until < t) return ['ENDED','muted'];
  if(d.valid_from > t) return ['STARTS '+dateLabel(d.valid_from),'info'];
  return ['ACTIVE','ok'];
}
function viewAPromos(){
  const uses = id => A.payments.filter(p=>p.discount_id===id && p.status!=='rejected');
  return `<div class="card"><div class="row between gap wrapf"><div><h3>🎁 Discounts</h3>
      <small class="muted">Discounts on landlords' subscription payments. The best one that applies is used automatically.</small></div>
      <button class="btn sm" onclick="discountForm()">➕ New discount</button></div></div>
    ${A.discounts.map(d=>{ const [st,cls]=dStatus(d), u=uses(d.id);
      return `<div class="card"><div class="row between gap"><div class="grow">
          <h3>${dText(d)} <small class="muted">· ${d.new_users_only?'🆕 New landlords':d.landlord_id?esc(lName(d.landlord_id)):'ALL landlords'}</small></h3>
          <small class="muted">${d.new_users_only?'First payment only'+(d.new_user_days?` · signed up within ${d.new_user_days} days`:''):d.once_per_landlord?'Next payment only':'Every payment while active'} · from ${dateLabel(d.valid_from)}${d.valid_until?' to '+dateLabel(d.valid_until):''}${d.label?' · '+esc(d.label):''}</small></div>
          <span class="badge ${cls}">${st}</span></div>
        <div class="list-item"><span class="muted">Used</span><b>${u.length}× · ${peso(sum(u,'discount_amount'))} given</b></div>
        <div class="row gap wrapf" style="margin-top:8px">
          <button class="btn sm ghost" onclick="toggleDiscount(${d.id})">${d.is_active?'⏸ Turn off':'▶️ Turn on'}</button>
          <button class="btn sm danger" onclick="delDiscount(${d.id})">🗑 Delete</button></div></div>`; }).join('')
      || '<div class="card muted">No discounts yet. Tap ➕ New discount.</div>'}`;
}
function discountForm(lid){
  openModal(`<h3>🎁 New discount</h3>
    <form id="dF" class="form">
      <label>For<select name="who"><option value="new">🆕 New landlords (first payment)</option><option value="" ${lid?'':'selected'}>ALL landlords</option>
        ${A.landlords.map(l=>`<option value="${l.landlord_id}" ${l.landlord_id===lid?'selected':''}>${esc(l.business_name)} (@${esc(l.owner_username||'')})</option>`).join('')}</select></label>
      <div class="two"><label>Type<select name="kind"><option value="percent">Percent (%)</option><option value="amount">Fixed amount (₱)</option></select></label>
        <label>Value<input type="number" name="value" step="0.01" min="0.01" inputmode="decimal" required placeholder="e.g. 2"></label></div>
      <label>Reason (landlord sees this)<input name="label" placeholder="e.g. Thank you for referring a friend"></label>
      <div class="two"><label>Starts<input type="date" name="from" required value="${today()}"></label>
        <label>Ends (optional)<input type="date" name="until"></label></div>
      <label id="newDays">Only if they signed up within (days, optional)<input type="number" name="days" min="1" inputmode="numeric" placeholder="e.g. 30 · blank = any new landlord who hasn't paid yet"></label>
      <div class="choice" id="onceBox">
        <label><input type="radio" name="once" value="1" checked><div><b>Next payment only</b><br><small class="muted">Used once by each landlord.</small></div></label>
        <label><input type="radio" name="once" value="0"><div><b>Every payment while active</b><br><small class="muted">Until the end date or until you turn it off.</small></div></label>
      </div>
      <small class="muted">The landlord gets a notification, and the Plan page shows the lower price.</small>
      <button class="btn">Create discount</button>
    </form><button class="btn ghost" onclick="closeModal()">Cancel</button>`);
  const f=document.getElementById('dF');
  const sync=()=>{ const n=f.who.value==='new'; document.getElementById('newDays').classList.toggle('hidden',!n); document.getElementById('onceBox').classList.toggle('hidden',n); };
  f.who.onchange=sync; if(lid) f.who.value=String(lid); sync();
  f.onsubmit = async e=>{
    e.preventDefault();
    const v=+f.value.value;
    if(f.kind.value==='percent' && v>100) return toast('Percent must be 100 or less.','bad');
    if(f.until.value && f.until.value < f.from.value) return toast('End date is before the start date.','bad');
    const isNew=f.who.value==='new';
    const { error } = await sb.from('discounts').insert({ landlord_id:(isNew||!f.who.value)?null:+f.who.value, kind:f.kind.value, value:v,
      label:f.label.value.trim()||null, valid_from:f.from.value, valid_until:f.until.value||null,
      once_per_landlord:isNew?true:f.once.value==='1', new_users_only:isNew, new_user_days:isNew&&f.days.value?+f.days.value:null, is_active:true });
    if(error) return toast(error.message,'bad');
    closeModal(); toast('Discount created ✓ Landlord(s) notified.'); await loadAdmin(); setTab('promos');
  };
}
async function toggleDiscount(id){
  const d=A.discounts.find(x=>x.id===id);
  const { error } = await sb.from('discounts').update({ is_active:!d.is_active }).eq('id',id);
  if(error) return toast(error.message,'bad');
  toast(d.is_active?'Discount turned off':'Discount turned on'); await loadAdmin(); render();
}
async function delDiscount(id){
  if(!confirm('Delete this discount? Payments that already used it keep their discounted amount.')) return;
  const { error } = await sb.from('discounts').delete().eq('id',id);
  if(error) return toast(error.message,'bad');
  toast('Deleted'); await loadAdmin(); render();
}

/* ---------- SETTINGS ---------- */
function viewASettings(){
  const s=S.settings;
  return `<div id="notifBox"></div>
    <div class="card"><h3>🏦 Bank account for subscriptions</h3>
    <form id="setF" class="form">
      <label>Bank name<input name="bank_name" value="${esc(s.bank_name||'')}" placeholder="e.g. BDO, BPI, Landbank"></label>
      <div class="two"><label>Account name<input name="bank_account_name" value="${esc(s.bank_account_name||'')}"></label>
        <label>Account number<input name="bank_account_number" value="${esc(s.bank_account_number||'')}" inputmode="numeric"></label></div>
      <label>Extra payment instructions (optional)<input name="payment_note" value="${esc(s.payment_note||'')}" placeholder="e.g. Send a screenshot to our Facebook page too"></label>
      <label>Announcement to all landlords (optional)<textarea name="announcement" placeholder="e.g. New feature: print all slips at once!">${esc(s.announcement||'')}</textarea></label>
      <button class="btn">💾 Save</button>
    </form></div>
    <div class="card"><h3>📦 Plans</h3>
      ${S.plans.map(p=>`<div class="list-item"><span><b>${esc(p.name)}</b> · up to ${p.unit_limit} units</span><span>${peso(p.price_monthly)}/mo · ${peso(p.price_yearly)}/yr</span></div>`).join('')}
      <small class="muted">To change prices or limits, edit the <b>plans</b> table in Supabase (Table Editor).</small></div>
    <div class="card"><h3>👤 My profile</h3><form id="profForm" class="form">
      <div class="two"><label>Full name<input name="full_name" value="${esc(me.full_name||'')}"></label>
        <label>Mobile<input name="phone" value="${esc(me.phone||'')}"></label></div>
      <button class="btn ghost">Save profile</button></form></div>`;
}
function bindASettings(){
  notifCard('Get a notification when a landlord signs up or sends a bank transfer.');
  document.getElementById('setF').onsubmit = async e=>{
    e.preventDefault(); const f=e.target;
    const vals = { bank_name:f.bank_name.value.trim(), bank_account_name:f.bank_account_name.value.trim(),
      bank_account_number:f.bank_account_number.value.trim(), payment_note:f.payment_note.value.trim()||null,
      announcement:f.announcement.value.trim()||null };
    const { error } = await sb.from('app_settings').update({ ...vals, updated_at:new Date().toISOString() }).eq('id',1);
    if(error) return toast(error.message,'bad');
    S.settings={...S.settings, ...vals};
    toast('Saved ✓');
  };
  document.getElementById('profForm').onsubmit = saveProfile;
}

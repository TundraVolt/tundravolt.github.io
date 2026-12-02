/* =====================================================================
   TUNDRAVOLT SaaS — TENANT page (view only)
   ===================================================================== */
async function loadTenant(){
  S.landlord=null; S.units=[]; S.readings=[]; S.mainBills=[];
  if(!me.unit_id || !me.landlord_id) return;
  const [l,u,r,m] = await Promise.all([
    sb.from('landlords').select('id,business_name,contact_phone,address,rate_mode').eq('id',me.landlord_id).maybeSingle(),
    sb.from('units').select('*').eq('id',me.unit_id),
    sb.from('readings').select('*').eq('unit_id',me.unit_id).order('billing_month',{ascending:false}),
    sb.from('main_bills').select('*').eq('landlord_id',me.landlord_id).order('billing_month',{ascending:false})
  ]);
  const err=[l,u,r,m].find(x=>x.error); if(err) toast('Load error: '+err.error.message,'bad');
  S.landlord=l.data; S.units=u.data||[]; S.readings=r.data||[]; S.mainBills=m.data||[];
}

function renderTenant(){
  const u=S.units[0];
  if(!u){
    app.innerHTML = shell(`<div class="card"><h3>⏳ Not linked yet</h3><p class="muted">Your login is not linked to a unit. Please ask your landlord.</p>
      <button class="btn ghost" onclick="refreshAll()">🔄 Check again</button></div>`, me.full_name||me.username);
    return;
  }
  const rs=S.readings, last=rs[0], unpaid=unpaidOf(rs), L=S.landlord||{};
  const mb = last && last.rate_source==='main_bill' ? mainBillOf(last.billing_month) : null;
  app.innerHTML = shell(`
    <div id="notifBox"></div>
    <div class="card billbig">
      ${last?`<small class="muted">Latest bill · ${monthLabel(last.billing_month)}</small>
        <div class="big">${peso(last.amount)}</div>
        <div class="muted">${num(last.kwh)} kWh × ${peso(last.rate)}</div>
        ${mb?`<small class="muted">Rate from the main bill: ${peso(mb.total_amount)} ÷ ${num(mb.total_kwh)} kWh (no markup)</small>`:''}
        <div style="margin:10px 0">${badge(last)}</div>
        <button class="btn" onclick="showSlip(${last.id})">🧾 View billing slip</button>`
      :`<h3>No bills yet</h3><p class="muted">Your bills will appear here once your landlord enters the readings.</p>`}
    </div>
    <div class="card row between gap"><div><small class="muted">Total unpaid</small><div class="big ${unpaid>0?'bad':'ok'}" style="font-size:1.6rem">${peso(unpaid)}</div></div>
      <div style="text-align:right"><small class="muted">${esc(L.business_name||'')}</small>${L.contact_phone?`<div><a href="tel:${esc(L.contact_phone.replace(/\s/g,''))}">📞 ${esc(L.contact_phone)}</a></div>`:''}</div></div>
    ${chart(rs)}
    <h3 class="section-title">📜 Bill history</h3>
    ${rs.map(r=>readingCard(r,false)).join('') || '<div class="card muted">No bills yet.</div>'}
  `, '🚪 '+u.name+(L.business_name?' · '+L.business_name:''));
  notifCard('Get a notification and an app badge when a new bill is posted.');
  clearBadge();
}

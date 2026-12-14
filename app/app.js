// EMerger: state, data, actions and views. Buildless vanilla JS (UI PRD v1.0).
const $=i=>document.getElementById(i),R=Math.round;
// Money: paise integers in, rupees out. Whole rupees drop ".00"; paise show 2 decimals (PRD §3.5).
const fm=p=>{const v=(p||0)/100;return'₹'+v.toLocaleString('en-IN',{minimumFractionDigits:Number.isInteger(v)?0:2,maximumFractionDigits:2})};
const sayM=p=>fm(p).replace('₹','rupees ');
const P=i=>R((parseFloat($(i)&&$(i).value)||0)*100);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const NM={pending_owner_approval:'Waiting for approval',queued:'In queue',awaiting_signature:'Sign agreement',awaiting_payout:'Payout pending',active:'Active',overdue:'Overdue',defaulted:'Defaulted',closed:'Closed',rejected:'Declined',cancelled:'Cancelled',expired:'Expired'};
const SC={pending_owner_approval:['in','clock'],queued:['in','clock'],awaiting_signature:['wa','pen'],awaiting_payout:['wa','send'],active:['ok','check'],overdue:['bad','alert'],defaulted:['bad','alert'],closed:['ok','check'],rejected:['bad','x'],cancelled:['',''],expired:['','clock']};
const LIVE=['pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted'],OPEN=['active','overdue','defaulted'],PAST=['closed','rejected','cancelled','expired'];
let sb,isOwnerMail=false,me=null,D=null,hasUser=false,tab=null,msg='',mk='e',srv=false,busy=false,tm,booted=false,drawer=false,lfilt='all',clr;
let cf=null,mq='',mf='all',hf='all',feesSheet=false,off=!navigator.onLine,backOn=false,upd=false;
const ist=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const dd=d=>Math.round((Date.parse(d)-Date.parse(ist()))/864e5);
const fd=d=>d?new Date(d).toLocaleDateString('en-IN',{day:'numeric',month:'short'}):'';
const fdy=d=>d?new Date(d).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'';
const fdt=d=>d?new Date(d).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'';
const rel=n=>n===0?'today':n===1?'tomorrow':n>1?'in '+n+' days':n===-1?'1 day ago':-n+' days ago';
const ago=t=>{const s=(Date.now()-Date.parse(t))/1000;return s<3600?Math.max(1,R(s/60))+' min ago':s<86400?R(s/3600)+' h ago':R(s/86400)+' d ago'};
const U=id=>(D.pr.find(u=>u.id===id)||{full_name:'?',upi_id:''});
const first=n=>String(n||'').trim().split(/\s+/)[0];
const outP=l=>l.principal-D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed').reduce((s,r)=>s+r.principal_paid,0);
const lfDue=l=>D.lf.filter(f=>f.loan_id===l.id).reduce((s,f)=>s+f.amount,0)-l.late_fee_paid;
const fee=a=>R(a*D.set.fee_rate_bps/10000);
const autoMax=()=>Math.floor(me.current_limit*D.set.auto_approve_pct/100);
const upiTail=u=>{u=String(u||'');const i=u.indexOf('@');return i<0?u:'…'+u.slice(i)};
const maskMob=m=>m?'••••••'+String(m).slice(-4):'–';
const upi=(pa,pn,a,n)=>'upi://pay?pa='+encodeURIComponent(pa).replace('%40','@')+'&pn='+encodeURIComponent(pn)+(a?'&am='+(a/100).toFixed(2):'')+'&cu=INR&tn='+encodeURIComponent((n||'EMerger').slice(0,40));
const MT=[['dash','Dashboard','home'],['pay','Pay','qr'],['save','Save','trend'],['loans','Loans','file']],OT=[['inbox','Inbox','inbox'],['members','Members','users'],['pool','Pool','wallet'],['reports','Reports','chart'],['settings','More','gear']];
const TITLE={dash:'Dashboard',pay:'Pay',save:'Save',loans:'Loans',profile:'Profile',inbox:'Inbox',members:'Members',pool:'Pool',reports:'Reports',settings:'More'};

async function boot(){
 if(!window.CFG||CFG.url.includes('YOUR-PROJECT')){$('app').innerHTML='<div class="note bad">Open <code>app/config.js</code> and paste your Supabase URL and anon key.</div>';return}
 sb=supabase.createClient(CFG.url,CFG.key,{auth:{flowType:'pkce'}});
 sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'){me=null;D=null;hasUser=false;tab=null;drawer=false;cf=null;draw()}});
 const {data}=await sb.auth.getSession();
 if(data.session)await enter();else draw();
}
async function enter(){
 const {data:{user}}=await sb.auth.getUser();
 if(!user){draw();return}
 hasUser=true;
 const r=await sb.from('profiles').select('*').eq('id',user.id).maybeSingle();
 me=r.data;
 if(!me)isOwnerMail=!!(await sb.rpc('is_owner_email')).data;
 if(me){tab=me.role==='owner'?'inbox':'dash';if(hasPin())locked=true;await load();if(!booted){booted=true;sb.channel('live').on('postgres_changes',{event:'*',schema:'public'},()=>{clearTimeout(tm);tm=setTimeout(load,400)}).subscribe()}}
 draw();
}
async function load(){
 const q=(t,o)=>{let x=sb.from(t).select('*');return o?x.order(o,{ascending:false}):x};
 const [lo,re,lf,pr,nt,se,lh]=await Promise.all([q('loans','id'),q('repayments','id'),q('late_fees'),q('profiles'),sb.from('notifications').select('*').order('id',{ascending:false}).limit(20),q('settings'),sb.from('limit_history').select('*').order('id',{ascending:false}).limit(30)]);
 D={loans:lo.data||[],reps:re.data||[],lf:lf.data||[],pr:pr.data||[],nt:nt.data||[],lh:lh.data||[],set:Object.fromEntries((se.data||[]).map(s=>[s.key,+s.value]))};
 if(me.role==='owner'){
  const [le,au,iv,fs]=await Promise.all([sb.from('ledger_entries').select('*').order('id',{ascending:false}).limit(30),sb.from('audit_log').select('*').order('id',{ascending:false}).limit(30),q('invites','created_at'),sb.rpc('pool_summary')]);
  D.led=le.data||[];D.au=au.data||[];D.iv=iv.data||[];D.fs=fs.data;
 }
 const m1=new Date(ist()+'T00:00:00');m1.setDate(1);const mFirst=m1.toLocaleDateString('en-CA');
 const [bo,bp,ba]=await Promise.all([q('funds','id'),q('fund_payouts','id'),sb.from('fund_accruals').select('fund_id,d,amount').gte('d',mFirst)]);
 D.funds=bo.data||[];D.bpay=bp.data||[];D.bacc=ba.data||[];
 if(me.role!=='owner'){const [dsh,pt]=await Promise.all([sb.rpc('member_dashboard'),sb.from('pay_transactions').select('*').order('created_at',{ascending:false}).limit(1000)]);D.dash=dsh.data||null;D.pay=pt.data||[]}
 D.owner=(await sb.rpc('owner_info')).data||{};
 const mm=D.pr.find(p=>p.id===me.id);if(mm)me=mm;
 if(!busy)draw();
 if(typeof payAfterLoad==='function')payAfterLoad();
}
// 30 s polling fallback when the realtime socket is down
setInterval(()=>{if(me&&D&&!document.hidden&&navigator.onLine&&!busy&&!cf&&!drawer&&rd===null&&!brd&&!presult&&!pscan)load()},30000);

const utrOf=id=>($(id)&&$(id).value||'').replace(/\s+/g,'');
const ARGS={
 request_loan:()=>({amt:P('amt')}),cancel_loan:d=>({lid:+d.id}),
 approve_loan:d=>({lid:+d.id}),reject_loan:d=>({lid:+d.id}),queue_move:d=>({lid:+d.id,dir:+d.dir}),
 mark_paid:d=>({lid:+d.id,utr:utrOf('u'+d.id)}),submit_repayment:d=>({lid:+d.id,pa:payStep?payStep.amt:P('ra'),utr:utrOf('utr')}),
 confirm_repayment:d=>({rid:+d.id}),reject_repayment:d=>({rid:+d.id}),owner_cash:d=>({kind:d.k,amt:P('pa')}),
 set_limit:d=>({mid:d.id,amt:P('lm'+d.id)}),set_status:d=>({mid:d.id,st:d.v}),create_invite:()=>({}),daily_job:()=>({})};
const OK={create_invite:'Invite code created. Share it within 7 days.',daily_job:'Daily job ran.',approve_loan:'Approved. The member will be asked to sign.',reject_loan:'Done. The member has been told.',mark_paid:'Marked as paid. The due date starts today.',confirm_repayment:'Repayment confirmed and recorded in the ledger.',reject_repayment:'Repayment rejected. The member will be asked to check the UTR.',owner_cash:'Pool updated and recorded in the ledger.',set_limit:'Limit updated.',set_status:'Member updated.',cancel_loan:'Request cancelled.'};
const ACT={
 async google(){msg='Opening Google…';mk='i';banner();const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}});
  if(error){msg=error.message;mk='e'}},
 async join(){if(!onbOk(true))return;const mob=mobile();const {error}=await sb.rpc('join_app',{ic:$('ic').value.trim(),nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error){msg=error.message;srv=true}else{await enter();msg="You're in. Your starting limit is "+fm(me&&me.current_limit)+'.';mk='s'}},
 async claim(){if(!onbOk(false))return;const mob=mobile();const {error}=await sb.rpc('claim_owner',{nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error){msg=error.message;srv=true}else{msg='';await enter()}},
 async setmob(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('set_my_mobile',{mob});if(error){msg=error.message;srv=true}else{msg='';await enter()}},
 async logout(){cf=null;await sb.auth.signOut()},
 bell(){drawer=!drawer;if(drawer)seenAll()},
 profile(){tab=me.role==='owner'?'settings':'profile';drawer=false;window.scrollTo(0,0)},
 lockbtn(){if(hasPin()){locked=true;drawer=false}else{showPin=true;drawer=false;tab=me.role==='owner'?'settings':'profile';msg='Set a PIN below to use the lock.';mk='i'}},
 fees(){feesSheet=true},
};
function mobile(){const m=($('mob').value||'').replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(m)){msg='Enter a valid 10 digit Indian mobile number.';return null}return m}
// onboarding inline validation (PRD §6.2): on blur, never block typing
const VAL={ic:v=>v.trim().length<6?'Enter the invite code from the owner':'',nm:v=>v.trim().length<2?'Enter your full name':'',
 mob:v=>/^[6-9]\d{9}$/.test(v.replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,''))?'':'10 digits, starting with 6, 7, 8 or 9',up:v=>/^[\w.\-]{2,}@[a-zA-Z][\w.\-]{1,}$/.test(v.trim())?'':'Looks like name@bank'};
function vfield(id){const i=$(id),h=$('h_'+id);if(!i||!h||!VAL[id])return true;const e=VAL[id](i.value);h.textContent=e||h.dataset.ok||'';h.classList.toggle('bad',!!e);i.setAttribute('aria-invalid',e?'true':'false');return !e}
function onbOk(inv){let ok=true;for(const k of (inv?['ic']:[]).concat(['nm','mob','up']))ok=vfield(k)&&ok;if(!ok){msg='Please fix the highlighted fields.';mk='e'}return ok}

// ---- confirm sheets for every irreversible or money action (PRD principle 5)
const row=(a,b,c)=>'<div class="kv'+(c?' '+c:'')+'"><span>'+a+'</span><b>'+b+'</b></div>';
const CF={
 request_loan(){const a=P('amt'),f=fee(a),m=me,ap=autoMax();
  if(m.status!=='active')return'Your account is '+m.status+'. Contact the owner.';
  if(!a)return'Enter an amount first.';if(a<D.set.min_loan)return'Minimum is '+fm(D.set.min_loan)+'.';if(a>m.current_limit)return'Your limit is '+fm(m.current_limit)+'.';
  return{t:'Request '+fm(a)+'?',b:'<div class="box">'+row('You request',fm(a))+row('Processing fee ('+D.set.fee_rate_bps/100+'%)','− '+fm(f))+row('You receive','<span class="pos">'+fm(a-f)+'</span>','tot')+row('You repay',fm(a)+' within '+D.set.term_days+' days')+'</div><p class="mu">'+(a<=ap?'This is approved instantly. Next you will read and sign the agreement.':'The owner will review this request. You will get a notification.')+'</p>',ok:'Request loan'}},
 cancel_loan(d){const l=D.loans.find(x=>x.id===+d.id);return{t:'Cancel this request?',b:'<p>Your request for <b>'+fm(l.principal)+'</b> will be cancelled. You can request again later.</p>',ok:'Cancel request',no:'Keep it',bad:1}},
 approve_loan(d){const l=D.loans.find(x=>x.id===+d.id),m=U(l.member_id),fr=(D.fs||{}).free||0;
  return{t:'Approve '+fm(l.principal)+' for '+esc(m.full_name)+'?',b:'<div class="box">'+row('Loan',fm(l.principal))+row('They receive',fm(l.principal-l.disbursal_fee))+row('Free pool after',fr>=l.principal?fm(fr-l.principal):'<span class="neg">Short by '+fm(l.principal-fr)+'</span>')+'</div><p class="mu">'+(fr>=l.principal?'They will be asked to read and sign the agreement. You pay out after they sign.':'The pool is short, so the request will wait in the queue until cash is free.')+'</p>',ok:'Approve'}},
 reject_loan(d){const l=D.loans.find(x=>x.id===+d.id),m=U(l.member_id),pre=['pending_owner_approval','queued'].includes(l.status);
  return{t:(pre?'Decline ':'Cancel ')+esc(first(m.full_name))+"'s "+fm(l.principal)+(pre?' request?':' loan?'),b:'<p>'+(pre?'They will be told the request was declined.':'No money has been sent yet. The loan will be cancelled and the reserved cash freed.')+'</p>',ok:pre?'Decline':'Cancel loan',no:'Go back',bad:1}},
 mark_paid(d){const l=D.loans.find(x=>x.id===+d.id),m=U(l.member_id),a=l.principal-l.disbursal_fee,u=utrOf('u'+d.id);
  if(!/^\d{12}$/.test(u))return'Enter the 12-digit UTR from your UPI app first.';
  return{t:'Mark '+fm(a)+' as paid?',b:'<div class="box">'+row('Sent',fm(a))+row('To',esc(m.full_name))+row('UPI ID','<span class="mono">'+esc(m.upi_id)+'</span>')+row('UTR','<span class="mono">'+esc(u)+'</span>')+'</div><div class="note">Only confirm after '+fm(a)+' has left your account. The due date starts now.</div>',ok:'Mark as paid'}},
 confirm_repayment(d){const r=D.reps.find(x=>x.id===+d.id),l=D.loans.find(x=>x.id===r.loan_id),m=U(r.member_id),left=outP(l)-r.principal_paid,lfl=lfDue(l)-r.late_fee_paid;
  return{t:'Confirm '+fm(r.total_paid)+' from '+esc(m.full_name)+'?',b:'<div class="box">'+row('Principal',fm(r.principal_paid))+(r.late_fee_paid?row('Late fees',fm(r.late_fee_paid)):'')+row('UTR','<span class="mono">'+esc(r.utr)+'</span>')+row('Remaining after',left<=0&&lfl<=0?'<span class="pos">Loan closes</span>':fm(Math.max(0,left)+Math.max(0,lfl)),'tot')+'</div><p class="mu">This adds a line to the ledger and cannot be undone.</p>',ok:'Confirm repayment'}},
 reject_repayment(d){const r=D.reps.find(x=>x.id===+d.id),m=U(r.member_id);return{t:'Reject this UTR?',b:'<p>'+esc(first(m.full_name))+' will see:</p><div class="info">“We couldn\'t match this UTR. Please check it and send it again.”</div>',ok:'Reject UTR',no:'Go back',bad:1}},
 set_status(d){const m=U(d.id),v=d.v,T={suspended:['Suspend','They cannot request new loans until you reinstate them. They can still repay.'],blocked:['Block','They cannot request new loans. Use this for serious problems.'],active:['Reinstate','They can request loans again.']}[v];
  return{t:T[0]+' '+esc(m.full_name)+'?',b:'<p>'+T[1]+'</p>',ok:T[0],no:'Go back',bad:v!=='active'}},
 set_limit(d){const m=U(d.id),a=P('lm'+d.id);if(a<=0)return'Enter the new limit in rupees.';return{t:'Change '+esc(first(m.full_name))+"'s limit?",b:'<div class="box">'+row('Current',fm(m.current_limit))+row('New',fm(a),'tot')+'</div><p class="mu">They will get a notification. This is recorded in limit history.</p>',ok:'Change limit'}},
 owner_cash(d){const a=P('pa'),fs=D.fs||{};if(a<=0)return'Enter an amount first.';
  if(d.k==='withdrawal'&&a>(fs.free||0))return'Withdraw blocked: only '+fm(fs.free||0)+' is free. The rest is lent out or reserved for approved loans.';
  if(d.k==='revenue_to_pool'&&a>(fs.revenue||0))return'Only '+fm(fs.revenue||0)+' of revenue is available.';
  const T={topup:['Top up the pool by '+fm(a)+'?','Pool','+'+fm(a)],withdrawal:['Withdraw '+fm(a)+' from the pool?','Pool','−'+fm(a)],revenue_to_pool:['Move '+fm(a)+' of revenue to the pool?','Revenue → Pool',fm(a)]}[d.k];
  return{t:T[0],b:'<div class="box">'+row('Ledger line',T[1])+row('Amount',T[2],'tot')+'</div><p class="mu">This only updates your records. The app cannot move real money.</p>',ok:'Confirm'}},
 saverules(){const ch=[];for(const s of SETS){const el=$('s_'+s[0]);if(!el)continue;const v=Math.round(parseFloat(el.value)*s[2]);if(!Number.isFinite(v)||v<0)return s[1]+': enter a valid number.';if(v!==D.set[s[0]])ch.push(s[1]+' <b>'+setFmt(s,D.set[s[0]])+' → '+setFmt(s,v)+'</b>')}
  if(!ch.length)return'No changes to save.';return{t:'Save '+ch.length+' rule change'+(ch.length>1?'s':'')+'?',b:'<div class="box">'+ch.map(c=>'<div class="kv"><span>'+c+'</span></div>').join('')+'</div><p class="mu">Applies to new loans and future fees only. Loans already made keep their terms.</p>',ok:'Save rules'}},
 daily_job(){return{t:'Run the daily job now?',b:'<p>Marks overdue loans, adds late fees, expires old requests and sends reminders. Safe to run more than once a day.</p>',ok:'Run now'}},
};
const MONEY=new Set(['request_loan','cancel_loan','approve_loan','reject_loan','queue_move','mark_paid','submit_repayment','confirm_repayment','reject_repayment','owner_cash','set_limit','set_status','create_invite','daily_job','sign_loan','saverules','payupi','join','claim','setmob','exportcsv','ledgerpdf']);

document.addEventListener('click',async e=>{
 const md=e.target.classList&&e.target.classList.contains('md')&&!e.target.classList.contains('full')?e.target:null;
 if(md||e.target.closest('[data-x]')){closeSheets();return}
 const rl=e.target.closest('[data-reload]');if(rl){location.reload();return}
 const mv=e.target.closest('[data-rv]');if(mv){mv.textContent=mv.dataset.rv;return}
 const ps=e.target.closest('[data-paste]');if(ps){e.preventDefault();try{const t=(await navigator.clipboard.readText()).replace(/\D/g,'').slice(0,12),i=$(ps.dataset.paste);if(i){i.value=t;i.dispatchEvent(new Event('input',{bubbles:true}))}}catch(err){msg='Paste is blocked. Long-press the field and paste.';mk='i';banner()}return}
 const t=e.target.closest('[data-t]');if(t){tab=me&&me.role!=='owner'?({home:'loans',loan:'loans',history:'loans',funds:'save'}[t.dataset.t]||t.dataset.t):t.dataset.t;if(t.dataset.ls)lsec=t.dataset.ls;if(t.dataset.mf)mf=t.dataset.mf;drawer=false;window.scrollTo(0,0);draw();return}
 const bz=e.target.closest('#banner-zone .bn');if(bz){msg='';banner();return}
 const ch=e.target.closest('[data-chip]');if(ch){$('amt').value=ch.dataset.chip;prev();return}
 const lf=e.target.closest('[data-lf]');if(lf){lfilt=lf.dataset.lf;draw();return}
 const mfb=e.target.closest('[data-mf]');if(mfb){mf=mfb.dataset.mf;draw();return}
 const hfb=e.target.closest('[data-hf]');if(hfb){hf=hfb.dataset.hf;draw();return}
 const pf=e.target.closest('[data-pdf]');if(pf){e.preventDefault();makePdf(pf.dataset.pdf,pf.dataset.id);return}
 const b=e.target.closest('[data-a]');if(!b||b.disabled)return;const d=b.dataset;
 if(off&&MONEY.has(d.a)){msg="You're offline. Money actions are paused until you reconnect.";mk='i';banner();return}
 if(CF[d.a]&&d.cf&&!d.ok){const r=CF[d.a](d);if(typeof r==='string'){msg=r;mk='e';srv=false;banner();return}cf={...r,a:d.a,d:{...d}};renderModals();setTimeout(()=>{const x=document.querySelector('#modal-cf [data-ok]');if(x)x.focus()},50);return}
 if(d.ok)cf=null;
 b.disabled=true;msg='';mk='e';srv=false;busy=true;banner();renderModals();
 try{
  const f=ACT[d.a]||ACT2[d.a];
  if(f)await f(d);
  else{
   const {error}=await sb.rpc(d.a,ARGS[d.a](d));msg=error?error.message:(OK[d.a]||'');mk=error?'e':'s';srv=!!error;
   if(!error&&d.a==='submit_repayment'){payStep=null;msg='Repayment submitted. The owner will check their bank before confirming.'}
   if(!error&&d.a==='request_loan'){await load();const l=D.loans.find(x=>x.member_id===me.id&&LIVE.includes(x.status));
    msg=!l?'Request sent.':l.status==='awaiting_signature'?'Approved instantly. Read and sign the agreement next.':l.status==='queued'?'The pool is short right now, so your request is in the queue.':'Request sent to the owner for approval.'}
   if(!error&&d.a==='create_invite')tab='members';
   await load()}
 }catch(err){msg='Network problem. Please try again. Nothing was changed.';mk='e';srv=false}
 finally{busy=false;b.disabled=false}
 fresh=mk==='s'||!msg;draw()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(cf||drawer||feesSheet||rd!==null||brd||presult))closeSheets()});
function closeSheets(){const had=cf||feesSheet||rd!==null||brd||presult;cf=null;feesSheet=false;presult=null;if(rd!==null||brd){rd=null;brd=null;agrRead=false}if(drawer){drawer=false;draw();return}if(had)renderModals()}
document.addEventListener('input',e=>{const i=e.target.id;if(i==='amt')prev();else if(i==='ra')prevR();else if(i==='msq'){mq=e.target.value;draw()}gate()});
document.addEventListener('change',gate);
document.addEventListener('focusout',e=>{if(VAL[e.target.id]&&$('h_'+e.target.id))vfield(e.target.id)});
// buttons with data-need stay disabled until each listed field is valid: "id:12" = 12 digits, "id" alone = checked box
function gate(){document.querySelectorAll('[data-need]').forEach(b=>{b.disabled=!b.dataset.need.split(',').every(n=>{const [id,len]=n.split(':'),el=$(id);if(!el)return false;const v=el.value.replace(/\s+/g,'');return len?v.length===+len&&/^\d+$/.test(v):el.checked})});
 document.querySelectorAll('[data-cnt]').forEach(c=>{const x=$(c.dataset.cnt);if(x)c.textContent=x.value.replace(/\s+/g,'').length+'/12'})}
function prev(){const a=P('amt'),f=fee(a),h=$('pvh'),m=me;if(!$('fp-a'))return;
 $('fp-a').textContent=fm(a);$('fp-f').textContent='− '+fm(f);$('fp-r').textContent=fm(Math.max(0,a-f));$('fp-o').textContent=fm(a);
 let e='';if(a&&a<D.set.min_loan)e='Minimum is '+fm(D.set.min_loan);else if(a>m.current_limit)e='Your limit is '+fm(m.current_limit);
 h.textContent=e||('Limit '+fm(m.current_limit)+' · Min '+fm(D.set.min_loan));h.classList.toggle('bad',!!e);$('amt').setAttribute('aria-invalid',e?'true':'false');
 $('fp-x').textContent=!a?'Approved instantly up to '+fm(autoMax()):a<=autoMax()?'Approved instantly':'Needs owner approval'}
function prevR(){const a=P('ra'),l=D.loans.find(x=>x.member_id===me.id&&OPEN.includes(x.status));if(!l||!$('pr-t'))return;const lf=lfDue(l);
 $('pr-p').textContent=fm(a);$('pr-t').textContent=fm(a+lf);const h=$('pr-h'),o=outP(l),bad=a<=0&&o>0||a>o;h.textContent=bad?'Enter between ₹0.01 and '+fm(o):'You can repay part now and the rest later.';h.classList.toggle('bad',bad)}

// ---- small view helpers
const tg=l=>{const [c,i]=SC[l.status]||['',''],ot=l.status==='closed'&&l.closed_on_time;return'<span class="chip '+(ot?'gold':c)+'">'+(i?ic(i,13):'')+(ot?'Closed on time ↑':NM[l.status])+'</span>'};
const kv=row;
const onTime=mid=>{const c=D.loans.filter(l=>l.member_id===mid&&l.status==='closed');return c.length?c.filter(l=>l.closed_on_time).length+' of '+c.length+' on time':'No closed loans yet'};
const sec=(t,r)=>'<div class="sec"><h2>'+t+'</h2>'+(r||'')+'</div>';
const EMP={inbox:'<path d="m5 12.5 4.5 4.5L19 7.5"/>',list:'<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',users:IC.users,wallet:IC.wallet};
const empty=(t,k,act)=>'<div class="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(EMP[k||'list'])+'</svg><p>'+t+'</p>'+(act||'')+'</div>';
const heroBig=(a,txt)=>'<div class="big" aria-label="'+(txt||sayM(a))+'">'+fm(a)+'</div>';
const RING='<svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true"><circle cx="12" cy="16" r="8"/><circle cx="20" cy="16" r="8"/></svg>';
const GG='<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';
function timeline(l){
 const reps=D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed'),lastRep=reps.map(r=>r.confirmed_at).sort().pop();
 if(['rejected','cancelled','expired'].includes(l.status))return'<ol class="tl"><li class="done"><i>'+ic('check',14)+'</i><div class="tb"><span>Requested</span><small>'+fd(l.created_at)+'</small></div></li><li class="x"><i>'+ic('x',14)+'</i><div class="tb"><span>'+NM[l.status]+'</span></div></li></ol>';
 const S=[['Requested',fd(l.created_at)],['Approved',''],['Signed',fd(l.signed_at)],['Paid out',fd(l.disbursed_at)],['Repaid',lastRep?fd(lastRep):''],['Closed',fd(l.closed_at)]];
 const k={pending_owner_approval:1,queued:1,awaiting_signature:2,awaiting_payout:3,active:4,overdue:4,defaulted:4,closed:6}[l.status]??1;
 if(k===4&&reps.length)S[4][1]=fm(l.principal-outP(l))+' so far';
 return'<ol class="tl" aria-label="Loan progress">'+S.map(([t,s],i)=>'<li class="'+(i<k?'done':i===k?'now':'')+'"'+(i===k?' aria-current="step"':'')+'><i>'+(i<k?ic('check',14):i+1)+'</i><div class="tb"><span>'+t+'</span><small>'+s+'</small></div></li>').join('')+'</ol>'}

// ---- sign-in and onboarding
const splash=(t,sub,body,prog)=>'<div class="splash"><div class="top"><div class="mark">'+RING+'<b>EMerger</b></div>'+(prog?'<div class="prog" aria-hidden="true">'+[0,1,2].map(i=>'<i class="'+(i<prog?'on':'')+'"></i>').join('')+'</div>':'')+'<h1>'+t+'</h1><p>'+sub+'</p></div><div class="pnl">'+body+'</div></div>';
function loginView(){return splash("Your circle's bank. Borrow, save and pay.",'Loans with clear terms, savings that earn every month, and UPI payments you can track.',
 '<div class="feat">'+ibb('file','in')+'<div><b>Borrow</b><span>See the fee, what you receive and what you repay before you ask. E-sign every loan</span></div></div><div class="feat">'+ibb('trend','ok')+'<div><b>Save</b><span>Emerger Fund: interest worked out every day, paid every month</span></div></div><div class="feat">'+ibb('qr')+'<div><b>Pay</b><span>Scan any UPI QR, pay in your own UPI app, and track what you spend</span></div></div>'+
 '<button class="gbtn blk mt" data-a="google">'+GG+'Continue with Google</button><p class="mu sm cn" style="margin-top:14px">Invite-only. No passwords: sign in with Google, and join with an invite code from the owner.</p><button type="button" class="txt blk sm" data-a="fees">How fees work</button>')}
const fld=(i,l,x,help,pre)=>'<label class="f" for="'+i+'">'+l+'</label>'+(pre?'<div class="pfx"><span>'+pre+'</span>':'')+'<input id="'+i+'" aria-describedby="h_'+i+'"'+(x||'')+'>'+(pre?'</div>':'')+'<div class="help" id="h_'+i+'" data-ok="'+esc(help||'')+'">'+(help||'')+'</div>';
function mobView(){return splash('Add your mobile number','Each member has one unique number.',fld('mob','Mobile number',' type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="98765 43210"','It cannot be used by another account.','+91')+'<button class="blk mt" data-a="setmob">Save and continue</button><button class="txt blk" data-a="logout">Sign out</button>')}
function joinView(){const ow=isOwnerMail;
 return splash(ow?'Set up your pool':'Join the circle',ow?'This Google account is the owner account.':'Enter the invite code the owner sent you.',
  (ow?'':fld('ic','Invite code',' class="mono" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="A1B2C3D4E5F6"','Valid for 7 days from when it was made.'))+fld('nm','Full name',' autocomplete="name" placeholder="As on your bank account"','')+fld('mob','Mobile number',' type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="98765 43210"','Your unique ID in the app.','+91')+fld('up','UPI ID',' autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="name@bank"','Money is sent here.')+
  '<button class="blk mt" data-a="'+(ow?'claim':'join')+'">'+(ow?'Create owner account':'Join the circle')+'</button><button class="txt blk" data-a="logout">Use another Google account</button>',2)}

// ---- member
function memberView(){return tab==='pay'?payView():tab==='save'?memberFunds():tab==='loans'?memberLoans():tab==='profile'?memberProfile():dashView()}
// Loans tab: the live loan (request, sign, repay) and the loan history
let lsec='current';
function memberLoans(){const l=myLive(),seg='<div class="seg mt" role="group" aria-label="Loans">'+[['current','Current'],['history','History']].map(([k,t])=>'<button data-t="loans" data-ls="'+k+'" class="'+(lsec===k?'on':'')+'" aria-pressed="'+(lsec===k)+'">'+t+'</button>').join('')+'</div>';
 return seg+(lsec==='history'?memberHistory():l&&OPEN.includes(l.status)?memberLoan():memberHome())}
const myLive=()=>D.loans.find(x=>x.member_id===me.id&&LIVE.includes(x.status));
function cashForm(){const m=me,ap=autoMax(),mn=D.set.min_loan,ch=[[mn,fm(mn)]];if(ap>mn&&ap<m.current_limit)ch.push([ap,fm(ap)]);if(m.current_limit>mn)ch.push([m.current_limit,'Max '+fm(m.current_limit)]);
 return'<div class="card"><h2>Request a loan</h2><label class="f mt0 cn" for="amt">How much?</label><div class="amt"><span>₹</span><input id="amt" type="number" inputmode="decimal" placeholder="0" min="0" aria-describedby="pvh"></div><div class="amtline"></div><p class="help cn" id="pvh">Limit '+fm(m.current_limit)+' · Min '+fm(mn)+'</p>'+
  '<div class="chips">'+ch.map(([v,t])=>'<button type="button" data-chip="'+v/100+'">'+t+'</button>').join('')+'</div>'+
  '<div class="box" aria-live="polite">'+kv('You request','<span id="fp-a">₹0</span>')+kv('Processing fee ('+D.set.fee_rate_bps/100+'%)','<span id="fp-f">− ₹0</span>')+kv('You receive','<span id="fp-r" class="pos">₹0</span>','tot')+'<div class="kv hi"><span>You repay</span><b><span id="fp-o">₹0</span> in '+D.set.term_days+' days</b></div><div style="height:8px"></div></div>'+
  '<button class="blk" data-a="request_loan" data-cf="1">Continue</button><p class="help cn" id="fp-x">Approved instantly up to '+fm(ap)+'</p></div>'}
function memberHome(){
 const m=me,l=myLive();let o='';
 if(m.status!=='active'&&!(l&&OPEN.includes(l.status))){
  return'<section class="hero bad"><div class="lb"><span>Account paused</span><span class="gl">'+esc(m.status)+'</span></div><div class="big">Paused</div><p class="sub">You cannot request new loans right now. Please contact the owner.</p></section>'+(D.owner.name?'<div class="card">'+kv('Owner',esc(D.owner.name))+'</div>':'')}
 if(!l){
  const lc=D.loans.filter(x=>x.member_id===m.id&&x.status==='closed').sort((a,b)=>Date.parse(b.closed_at)-Date.parse(a.closed_at))[0],lh=D.lh.find(x=>x.member_id===m.id&&x.reason==='growth');
  o+='<section class="hero"><div class="lb"><span>You can borrow up to</span><span class="gl">Limit</span></div>'+heroBig(m.current_limit)+'<p class="sub">Close each loan on time to raise your limit by '+fm(D.set.limit_step)+'.</p></section>';
  if(lc&&lc.closed_on_time&&lh&&Date.now()-Date.parse(lh.created_at)<7*864e5)o+='<div class="card goldcard"><div class="tx">'+ibb('trend','gold')+'<div class="bd"><b>On time again. Your limit is now '+fm(lh.new_limit)+'.</b><span class="mu sm">Up from '+fm(lh.old_limit)+'</span></div></div></div>';
  return o+cashForm()}
 const net=l.principal-l.disbursal_fee;
 if(['pending_owner_approval','queued'].includes(l.status)){
  const pos=l.status==='queued'?D.loans.filter(x=>x.status==='queued'&&x.queue_position<l.queue_position).length+1:0;
  return'<section class="hero"><div class="lb"><span>Request sent</span><span class="gl">'+NM[l.status]+'</span></div>'+heroBig(l.principal)+'<p class="sub">'+(l.status==='queued'?"The pool is short. You're #"+pos+' in line. Expires '+fd(l.queue_expires_at)+'.':'The owner is reviewing your request.')+'</p></section>'+liveCard(l)}
 if(l.status==='awaiting_signature')return'<section class="hero"><div class="lb"><span>Approved</span><span class="gl">'+NM[l.status]+'</span></div><div class="big">Ready to sign</div><p class="sub">Loan '+fm(l.principal)+' · you receive '+fm(net)+'</p></section>'+liveCard(l);
 if(l.status==='awaiting_payout')return'<section class="hero"><div class="lb"><span>Owner is sending</span><span class="gl">'+NM[l.status]+'</span></div><div class="big" aria-label="Owner is sending '+sayM(net)+'">'+fm(net)+'</div><p class="sub">To your UPI '+esc(upiTail(m.upi_id))+'. You will get a notification.</p></section>'+liveCard(l);
 const oP=outP(l),lf=lfDue(l),due=oP+lf,days=dd(l.due_date),paid=l.principal-oP,pc=R(paid*100/l.principal),pend=D.reps.find(r=>r.loan_id===l.id&&r.status==='pending'),g=D.set.grace_days;
 const late=l.status!=='active',daily=R(oP*D.set.late_fee_rate_bps_per_day/10000),feeIn=g+days+1;
 o+='<section class="hero'+(late?' bad':'')+'"><div class="lb"><span>'+(l.status==='defaulted'?'Account paused':late?'Overdue':'You owe')+'</span><span class="gl">'+NM[l.status]+'</span></div>'+heroBig(due)+
  '<p class="sub">'+(l.status==='defaulted'?'Settle '+fm(due)+' to continue.':late?(lf||feeIn<=0?'Late fee '+fm(daily)+' per day':'Late fees start '+rel(feeIn)+' ('+fm(daily)+' per day)'):'Due '+fd(l.due_date)+' · '+rel(days))+'</p>'+
  '<div class="meter" role="progressbar" aria-label="Repaid" aria-valuenow="'+pc+'" aria-valuemin="0" aria-valuemax="100"><i style="width:'+pc+'%"></i></div><div class="ft"><span>Repaid '+fm(paid)+'</span><span>Limit '+fm(m.current_limit)+'</span></div></section>';
 if(pend)o+='<div class="card"><span class="chip wa">'+ic('clock',13)+'Pending</span><p class="mt"><b>Waiting for the owner to confirm '+fm(pend.total_paid)+'</b></p><p class="mu sm">UTR …'+esc(String(pend.utr||'').slice(-4))+' · submitted '+fdt(pend.created_at)+'</p></div>';
 else o+='<div class="card">'+(late?'<span class="chip bad">'+ic('alert',13)+'Overdue</span>':days<=3?'<span class="chip wa">'+ic('clock',13)+'Due soon</span>':'<span class="chip ok">'+ic('check',13)+'On track</span>')+
  '<p class="mt"><b>Repay '+fm(due)+(late?' now':' by '+fd(l.due_date))+'</b></p><p class="mu sm">No repayment fee. '+(late?'Paying now stops more late fees.':'Late fees start after '+g+' grace days.')+'</p><button class="blk mt'+(late?' bad':'')+'" data-t="loan">Repay now</button></div>';
 if(!late)o+='<div class="card"><div class="kv"><span>Next limit if on time</span><b class="goldt">'+fm(m.current_limit+D.set.limit_step)+' ↑</b></div></div>';
 return o}
function liveCard(l){let b='<div class="box">'+kv('Loan',fm(l.principal))+kv('Processing fee','− '+fm(l.disbursal_fee))+kv('You receive',fm(l.principal-l.disbursal_fee),'tot')+'</div>';
 if(l.status==='awaiting_signature')b+=signBox(l)+'<button class="txt blk" data-a="cancel_loan" data-cf="1" data-id="'+l.id+'">Cancel request</button>';
 if(['pending_owner_approval','queued'].includes(l.status))b+='<p class="mu sm">'+(l.status==='queued'?'You will be asked to sign as soon as cash is free.':'You will get a notification when the owner decides.')+'</p><button class="sec2 blk mt" data-a="cancel_loan" data-cf="1" data-id="'+l.id+'">Cancel request</button>';
 if(l.status==='awaiting_payout')b+='<p class="mu sm">Signed '+fdt(l.signed_at)+'. Payouts usually arrive the same day.</p>';
 return'<div class="card">'+timeline(l)+b+'</div>'+(l.signed_at?signedCard(l):'')}
function memberLoan(){const l=myLive();
 if(!l)return'<div class="card mt">'+empty('No live loan right now.','wallet','<button class="sec2 mt" data-t="home">Request a loan</button>')+'</div>';
 if(!OPEN.includes(l.status))return'<div class="mt"></div>'+liveCard(l);
 const oP=outP(l),lf=lfDue(l),paid=l.principal-oP,pend=D.reps.find(r=>r.loan_id===l.id&&r.status==='pending'),last=D.reps.filter(r=>r.loan_id===l.id).sort((a,b)=>b.id-a.id)[0],rs=D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed');
 let o='<div class="card mt"><div class="row sb nw mt0"><div class="f1"><span class="mu sm">Remaining to pay</span><div class="big" aria-label="'+sayM(oP+lf)+'">'+fm(oP+lf)+'</div></div>'+tg(l)+'</div>'+timeline(l)+
  '<div class="box">'+kv('Principal',fm(l.principal))+kv('Processing fee (at payout)',fm(l.disbursal_fee))+kv('You received',fm(l.principal-l.disbursal_fee))+kv('Repaid',fm(paid))+kv('Late fees',fm(lf))+kv('Remaining',fm(oP+lf),'tot')+'</div>'+
  kv('Due date',fdy(l.due_date)+' · '+rel(dd(l.due_date)))+'</div>';
 if(pend)o+='<div class="card"><span class="chip wa">'+ic('clock',13)+'Pending</span><p class="mt"><b>Waiting for the owner to confirm '+fm(pend.total_paid)+'</b></p><p class="mu sm">UTR …'+esc(String(pend.utr||'').slice(-4))+' · submitted '+fdt(pend.created_at)+'. The owner checks their bank before confirming.</p></div>';
 else{if(last&&last.status==='rejected')o+='<div class="note bad">We couldn\'t match your last UTR (…'+esc(String(last.utr||'').slice(-4))+'). Please check it and send it again.</div><div class="mt"></div>';o+='<div class="card">'+repayBox(l,oP)+'</div>'}
 o+=signedCard(l);
 if(rs.length)o+=sec('Receipts')+'<div class="card">'+rs.map(r=>'<div class="tx">'+ibb('check','ok')+'<div class="bd"><b>'+fm(r.total_paid)+'</b><span class="mu sm">'+fdt(r.confirmed_at)+' · UTR …'+esc(String(r.utr||'').slice(-4))+'</span></div><button class="ghost cp" data-pdf="receipt" data-id="'+r.id+'">'+ic('download',16)+'PDF</button></div>').join('')+'</div>';
 return o}
function signedCard(l){if(!l.signed_at)return'';const h=l.agreement_hash||'';
 return sec('Agreement')+'<div class="card"><div class="tx">'+ibb('pen','in')+'<div class="bd"><b>Signed by '+esc(l.signed_name||me.full_name)+'</b><span class="mu sm">'+fdt(l.signed_at)+(h?' · fingerprint <span class="mono">'+esc(h.slice(0,8))+'</span>':'')+'</span></div></div><div class="row">'+(h?cpBtn(h,'Copy fingerprint'):'')+'<button class="ghost cp" data-pdf="agreement" data-id="'+l.id+'">'+ic('download',16)+'Agreement PDF</button></div></div>'}
function memberHistory(){
 let past=D.loans.filter(l=>l.member_id===me.id&&PAST.includes(l.status));
 if(hf==='closed')past=past.filter(l=>l.status==='closed');if(hf==='late')past=past.filter(l=>l.status==='closed'&&!l.closed_on_time);
 const by={};past.forEach(l=>{const k=new Date(l.created_at).toLocaleDateString('en-IN',{month:'long',year:'numeric'});(by[k]=by[k]||[]).push(l)});
 let o='<div class="seg mt" role="group" aria-label="Filter">'+[['all','All'],['closed','Closed'],['late','Late']].map(([k,t])=>'<button data-hf="'+k+'" class="'+(hf===k?'on':'')+'" aria-pressed="'+(hf===k)+'">'+t+'</button>').join('')+'</div>';
 o+=Object.keys(by).map(k=>'<p class="grp">'+k+'</p><div class="card">'+by[k].map(l=>{const rs=D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed');
  return'<details class="hist"><summary><div class="bd"><b>'+fm(l.principal)+'</b><span class="mu sm">Loan #'+l.id+' · '+fd(l.created_at)+'</span></div>'+tg(l)+'</summary><div class="box">'+kv('Processing fee',fm(l.disbursal_fee))+kv('Late fees paid',fm(l.late_fee_paid))+(l.closed_at?kv('Closed',fdy(l.closed_at)):'')+'</div><div class="row mt0">'+(l.signed_at?'<button class="ghost cp" data-pdf="agreement" data-id="'+l.id+'">'+ic('download',16)+'Agreement</button>':'')+rs.map(r=>'<button class="ghost cp" data-pdf="receipt" data-id="'+r.id+'">'+ic('download',16)+'Receipt '+fm(r.total_paid)+'</button>').join('')+'</div></details>'}).join('')+'</div>').join('')||'<div class="card">'+empty(hf==='all'?'No loans yet. Your first one will show here.':'Nothing here.')+'</div>';
 const lh=D.lh.filter(x=>x.member_id===me.id).slice().reverse();
 o+=sec('Limit history')+'<div class="card">'+(lh.length?spark([lh[0].old_limit].concat(lh.map(x=>x.new_limit)))+'<div class="row sb sm mu mt0"><span>'+fm(lh[0].old_limit)+'</span><span>Now '+fm(me.current_limit)+'</span></div>':empty('Your limit grows when you close a loan on time.','list'))+'</div>';
 o+='<div class="card"><div class="tx">'+ibb('file','in')+'<div class="bd"><b>Account statement</b><span class="mu sm">All your loans and repayments in one PDF</span></div><button class="ghost cp" data-pdf="statement" data-id="'+me.id+'">'+ic('download',16)+'PDF</button></div></div>';
 return o}
function spark(v){const w=300,h=60,mx=Math.max(...v),mn=Math.min(...v),sx=i=>v.length<2?w/2:i*w/(v.length-1),sy=x=>mx===mn?h/2:h-6-(x-mn)*(h-12)/(mx-mn);
 return'<svg viewBox="0 0 '+w+' '+h+'" width="100%" height="60" preserveAspectRatio="none" role="img" aria-label="Limit grew from '+fm(v[0])+' to '+fm(v[v.length-1])+'"><polyline fill="none" stroke="var(--gold)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke" points="'+v.map((x,i)=>sx(i)+','+sy(x)).join(' ')+'"/></svg>'}
function memberProfile(){
 return'<div class="card cn mt">'+av(me.full_name,'lg')+'<h2 style="margin-top:10px;font-size:1.25rem">'+esc(me.full_name)+'</h2><span class="mu sm">'+esc(me.email||'')+'</span></div><div class="card"><h3>Details</h3>'+kv('Mobile','<span class="mono">'+esc(me.mobile||'')+'</span>')+kv('UPI ID','<span class="mono">'+esc(me.upi_id)+'</span>')+kv('Credit limit',fm(me.current_limit))+kv('Account',esc(me.status))+'<p class="help">To change your UPI ID, ask the owner.</p></div>'+
  '<div class="card"><h3>Documents</h3><button class="lrow" data-pdf="statement" data-id="'+me.id+'">'+ibb('download','in')+'<span>Download statement</span></button><button class="lrow" data-a="fees">'+ibb('file','gr')+'<span>How fees work</span></button></div>'+securityCard()}
function securityCard(){return(showPin?pinCard():'')+'<div class="card"><h3>Security</h3><button class="lrow" data-a="pinui">'+ibb('shield','in')+'<span>'+(hasPin()?'Change or remove PIN lock':'Set a PIN lock')+'</span></button><button class="lrow" data-a="lockbtn">'+ibb('lock','gr')+'<span>Lock app now</span></button><button class="lrow bad" data-a="logout">'+ibb('out','bad')+'<span>Sign out</span></button></div>'}
const feesHtml=()=>{const S=D&&D.set&&D.set.fee_rate_bps?D.set:{fee_rate_bps:500,term_days:30,grace_days:7,late_fee_rate_bps_per_day:40,late_fee_max_days:30},f=R(100000*S.fee_rate_bps/10000);
 return'<div class="md" id="modal-fees" role="dialog" aria-modal="true" aria-labelledby="fees-t"><div class="sheet"><div class="grab"></div><h2 id="fees-t">How fees work</h2><div class="box">'+kv('Processing fee',S.fee_rate_bps/100+'% of the loan, once, at payout')+kv('Repayment fee','None')+kv('Interest','None')+kv('Term',S.term_days+' days')+kv('Grace period',S.grace_days+' days after the due date')+kv('Late fee',S.late_fee_rate_bps_per_day/100+'% of unpaid principal per day, up to '+S.late_fee_max_days+' days')+'</div><p class="mu">Example: borrow ₹1,000. The fee is '+fm(f)+', you receive '+fm(100000-f)+' and repay ₹1,000.</p><button class="blk mt" data-x="1">Got it</button></div></div>'};

// ---- owner
function ownerView(){return({inbox:ownerInbox,pool:ownerPool,members:ownerMembers,reports:ownerReports,settings:ownerSettings})[tab||'inbox']()}
const inboxN=()=>D.loans.filter(l=>['pending_owner_approval','awaiting_payout'].includes(l.status)).length+D.reps.filter(r=>r.status==='pending').length+fundInboxN();
const overdueAmt=()=>D.loans.filter(l=>['overdue','defaulted'].includes(l.status)).reduce((s,l)=>s+outP(l),0);
const dhd=(tag,cls,m,sub)=>'<div class="hd">'+av(m.full_name)+'<div class="bd"><b>'+esc(m.full_name)+'</b><span class="mu sm">'+sub+'</span></div><span class="chip '+cls+'">'+tag+'</span></div>';
function approveCard(l){const m=U(l.member_id),fr=(D.fs||{}).free||0;
 return'<div class="dc">'+dhd('Approve','in',m,ago(l.created_at))+'<div class="amtl">'+fm(l.principal)+'</div><div class="math">They receive '+fm(l.principal-l.disbursal_fee)+' after the '+fm(l.disbursal_fee)+' fee</div>'+
  '<div class="box">'+kv('Limit',fm(m.current_limit))+kv('Record',onTime(l.member_id))+kv('Account',esc(m.status))+kv(fr>=l.principal?'Free pool after':'Pool short by',fr>=l.principal?fm(fr-l.principal):'<span class="neg">'+fm(l.principal-fr)+'</span>')+'</div>'+
  (m.status!=='active'?'<div class="note bad">This member is '+esc(m.status)+'. Decline the request.</div>':'')+
  '<div class="two"><button class="sec2" data-a="reject_loan" data-cf="1" data-id="'+l.id+'">Decline</button><button data-a="approve_loan" data-cf="1" data-id="'+l.id+'"'+(m.status!=='active'?' disabled':'')+'>Approve</button></div></div>'}
function payRow(l){const m=U(l.member_id),a=l.principal-l.disbursal_fee,u=upi(m.upi_id,m.full_name,a,'Emerger loan #'+l.id);
 return'<div class="dc">'+dhd('Pay out','wa',m,'Signed '+ago(l.signed_at))+'<div class="amtl" aria-label="Send '+sayM(a)+'">Send '+fm(a)+'</div><div class="math">'+fm(l.principal)+' loan − '+fm(l.disbursal_fee)+' fee</div>'+
  '<div class="box">'+kv('Pay','<b>'+esc(m.full_name)+'</b> ('+esc(upiTail(m.upi_id))+')')+kv('UPI ID','<span class="mono">'+esc(m.upi_id)+'</span>')+'</div>'+
  (m.status!=='active'?'<div class="note bad">This member is '+esc(m.status)+'. Do not pay out. Cancel the loan instead.</div>':'<a class="btn blk" href="'+u+'">'+ic('send',18)+'Pay in UPI app</a><div class="row">'+cpBtn(m.upi_id,'Copy UPI ID')+cpBtn((a/100).toFixed(2),'Copy amount')+'</div><details class="mt"><summary>'+ic('qr',18)+'UPI app didn\'t open? Show QR</summary>'+qr(u)+'</details>'+
  '<label class="f" for="u'+l.id+'">UTR from your UPI app</label><div class="utrw"><input id="u'+l.id+'" class="mono" inputmode="numeric" maxlength="14" autocomplete="off" placeholder="12-digit UTR"><span class="cnt" data-cnt="u'+l.id+'">0/12</span></div>'+
  '<label class="ckr"><input type="checkbox" id="k'+l.id+'"><span>I have sent <b>'+fm(a)+'</b> to <b>'+esc(m.full_name)+'</b> and the money has left my account.</span></label>'+
  '<button class="blk" data-a="mark_paid" data-cf="1" data-id="'+l.id+'" data-need="u'+l.id+':12,k'+l.id+'" disabled>Mark as paid</button>')+
  '<div class="row"><a class="l sm" href="#" data-pdf="agreement" data-id="'+l.id+'">Signed agreement (PDF)</a><span class="sp"></span><button class="txt sm" data-a="reject_loan" data-cf="1" data-id="'+l.id+'">Cancel loan</button></div></div>'}
function confirmCard(r){const m=U(r.member_id),i=r.id;
 return'<div class="dc">'+dhd('Confirm','ok',m,ago(r.created_at))+'<div class="amtl">'+esc(first(m.full_name))+' paid '+fm(r.total_paid)+'</div>'+
  '<p class="mu sm mt">What the member says</p><div class="box mt0">'+kv('Amount',fm(r.total_paid))+kv('Principal',fm(r.principal_paid))+(r.late_fee_paid?kv('Late fees',fm(r.late_fee_paid)):'')+kv('UTR','<span class="mono">'+esc(r.utr)+'</span>')+kv('Sent',fdt(r.created_at))+'</div><div class="row mt0">'+cpBtn(r.utr,'Copy UTR')+'</div>'+
  '<p class="mu sm mt">Check in your bank or UPI app</p><label class="ckr"><input type="checkbox" id="ca'+i+'"><span>Amount '+fm(r.total_paid)+' received</span></label><label class="ckr"><input type="checkbox" id="cs'+i+'"><span>Sender is '+esc(m.full_name)+'</span></label><label class="ckr"><input type="checkbox" id="cu'+i+'"><span>UTR matches</span></label>'+
  '<div class="two"><button class="sec2" data-a="reject_repayment" data-cf="1" data-id="'+i+'">Reject UTR</button><button data-a="confirm_repayment" data-cf="1" data-id="'+i+'" data-need="ca'+i+',cs'+i+',cu'+i+'" disabled>Confirm</button></div></div>'}
function ownerInbox(){
 const old=(a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at),ls=s=>D.loans.filter(l=>l.status===s).sort(old),fs=D.fs||{},cs=ls('awaiting_payout'),ap=ls('pending_owner_approval'),rp=D.reps.filter(r=>r.status==='pending').sort(old),sg=ls('awaiting_signature'),n=cs.length+ap.length+rp.length+fundInboxN(),od=overdueAmt();
 let o='<div class="tiles mt"><div class="tile"><span>Free pool</span><b>'+fm(fs.free||0)+'</b></div><div class="tile"><span>Lent out</span><b>'+fm(fs.outstanding||0)+'</b></div><button class="tile tbtn'+(od?' bad':'')+'" data-t="members" data-mf="overdue"><span>Overdue</span><b>'+fm(od)+'</b></button></div>';
 if(!n)o+='<div class="card">'+empty('All caught up. Nothing is waiting for you.','inbox','<button class="sec2 mt" data-t="members">Invite a member</button>')+'</div>';
 if(ap.length)o+=sec('Needs approval','<span class="chip in">'+ap.length+'</span>')+ap.map(approveCard).join('');
 if(cs.length)o+=sec('Awaiting payout','<span class="chip wa">'+cs.length+'</span>')+cs.map(payRow).join('');
 o+=fundInbox();
 if(rp.length)o+=sec('Repayments to confirm','<span class="chip ok">'+rp.length+'</span>')+rp.map(confirmCard).join('');
 if(sg.length)o+=sec('Waiting for members to sign')+'<div class="card">'+sg.map(l=>'<div class="tx">'+av(U(l.member_id).full_name,'sm')+'<div class="bd"><b>'+esc(U(l.member_id).full_name)+'</b><span class="mu sm">'+fm(l.principal)+' · approved, not signed yet</span></div><button class="txt sm" data-a="reject_loan" data-cf="1" data-id="'+l.id+'">Cancel</button></div>').join('')+'</div>';
 const q=ls('queued').sort((a,b)=>a.queue_position-b.queue_position);
 if(q.length){const need=q.reduce((s,l)=>s+l.principal,0);o+=sec('Queued','<span class="chip">'+q.length+'</span>')+'<div class="card"><p class="mu sm">Needs '+fm(need)+' · free '+fm(fs.free||0)+(need>(fs.free||0)?' · top up '+fm(need-(fs.free||0))+' to clear it':'')+'</p>'+q.map((l,i)=>'<div class="tx">'+av(U(l.member_id).full_name,'sm')+'<div class="bd"><b>#'+(i+1)+' '+esc(U(l.member_id).full_name)+'</b><span class="mu sm">'+fm(l.principal)+' · expires '+fd(l.queue_expires_at)+'</span></div><button class="ghost cp" data-a="queue_move" data-dir="-1" data-id="'+l.id+'" aria-label="Move up">'+ic('up',16)+'</button><button class="ghost cp" data-a="queue_move" data-dir="1" data-id="'+l.id+'" aria-label="Move down">'+ic('down',16)+'</button></div>').join('')+'</div>'}
 return o}
function risk(m){const l=D.loans.find(x=>x.member_id===m.id&&OPEN.includes(x.status));if(m.status!=='active'||l&&l.status!=='active')return'bad';if(l&&dd(l.due_date)<=3)return'wa';return''}
function ownerMembers(){const ms=D.pr.filter(m=>m.role==='member'),act=(D.iv||[]).find(i=>i.status==='open'&&Date.parse(i.expires_at)>Date.now());
 const wa=act?'https://wa.me/?text='+encodeURIComponent('Join my EMerger circle. Open '+location.origin+location.pathname+' , sign in with Google and use invite code '+act.code+' (valid until '+fd(act.expires_at)+').'):'';
 let o='<div class="card mt"><h2>Invite a member</h2>'+(act?'<div class="code"><b>'+esc(act.code)+'</b><div class="mu sm">Expires '+fdy(act.expires_at)+'</div></div><div class="row">'+cpBtn(act.code,'Copy code')+'<a class="btn ghost cp" href="'+esc(wa)+'" target="_blank" rel="noopener">'+ic('share',16)+'Share on WhatsApp</a></div>':'<p class="mu sm">Codes work once and expire after 7 days.</p>')+
  '<button class="'+(act?'sec2 ':'')+'blk mt" data-a="create_invite">'+ic('plus',18)+(act?'New code':'Create invite code')+'</button>'+((D.iv||[]).length?'<details class="mt"><summary>Code history</summary>'+(D.iv||[]).slice(0,10).map(i=>{const ex=i.status==='open'&&Date.parse(i.expires_at)<=Date.now();return'<div class="kv"><span class="mono">'+esc(i.code)+'</span><b><span class="chip '+(i.status==='used'?'ok':i.status==='open'&&!ex?'in':'')+'">'+esc(ex?'expired':i.status)+'</span></b></div>'}).join('')+'</details>':'')+'</div>';
 let L=ms.filter(m=>!mq||(m.full_name+' '+(m.mobile||'')+' '+m.upi_id).toLowerCase().includes(mq.toLowerCase()));
 if(mf==='overdue')L=L.filter(m=>D.loans.some(l=>l.member_id===m.id&&['overdue','defaulted'].includes(l.status)));else if(mf!=='all')L=L.filter(m=>m.status===mf);
 o+=sec('Members','<span class="chip">'+ms.length+'</span>')+'<input id="msq" type="search" placeholder="Search name, mobile or UPI" aria-label="Search members" value="'+esc(mq)+'" autocomplete="off"><div class="seg mt">'+[['all','All'],['active','Active'],['overdue','Overdue'],['suspended','Suspended'],['blocked','Blocked']].map(([k,t])=>'<button data-mf="'+k+'" class="'+(mf===k?'on':'')+'" aria-pressed="'+(mf===k)+'">'+t+'</button>').join('')+'</div>';
 o+=L.map(m=>{const ll=D.loans.find(l=>l.member_id===m.id&&LIVE.includes(l.status)),rk=risk(m);
  return'<div class="card"><div class="tx">'+av(m.full_name)+'<div class="bd"><b>'+esc(m.full_name)+' <span class="rdot '+rk+'" role="img" aria-label="'+(rk==='bad'?'High risk':rk==='wa'?'Watch':'Good standing')+'"></span></b><span class="mu sm"><button class="mask" data-rv="'+esc(m.mobile||'')+'" title="Tap to show">'+maskMob(m.mobile)+'</button> · '+esc(upiTail(m.upi_id))+'</span></div><span class="chip '+(m.status==='active'?'ok':'bad')+'">'+esc(m.status)+'</span></div>'+
   '<div class="box">'+kv('Limit',fm(m.current_limit))+kv('Live loan',ll?NM[ll.status]+' · '+fm(OPEN.includes(ll.status)?outP(ll)+lfDue(ll):ll.principal):'None')+kv('Record',onTime(m.id))+'</div>'+
   '<details><summary>Manage</summary><label class="f mt0" for="lm'+m.id+'">New limit (₹)</label><div class="row nw mt0"><input id="lm'+m.id+'" type="number" inputmode="decimal" placeholder="'+m.current_limit/100+'"><button class="sec2" data-a="set_limit" data-cf="1" data-id="'+m.id+'">Change</button></div>'+
   '<div class="row">'+(m.status==='active'?'<button class="ghost cp" data-a="set_status" data-cf="1" data-v="suspended" data-id="'+m.id+'">Suspend</button><button class="ghost cp" data-a="set_status" data-cf="1" data-v="blocked" data-id="'+m.id+'">Block</button>':'<button class="sec2 cp" data-a="set_status" data-cf="1" data-v="active" data-id="'+m.id+'">Reinstate</button>'+(m.status!=='blocked'?'<button class="ghost cp" data-a="set_status" data-cf="1" data-v="blocked" data-id="'+m.id+'">Block</button>':''))+'<button class="ghost cp" data-pdf="statement" data-id="'+m.id+'">'+ic('download',16)+'Statement</button></div><p class="help">UPI ID <span class="mono">'+esc(m.upi_id)+'</span> · Mobile <span class="mono">'+esc(m.mobile||'–')+'</span></p></details></div>'}).join('')||'<div class="card">'+empty(ms.length?'No members match.':'Invite your first member to get started.','users')+'</div>';
 return o}
const LT={disbursal:'Loan payout',disbursal_fee:'Processing fee',repayment_principal:'Repayment',repayment_fee:'Repayment fee',late_fee:'Late fee',topup:'Top up',withdrawal:'Withdrawal',revenue_to_pool:'Revenue to pool',fund_in:'Fund money in',fund_out:'Fund paid back',fund_interest:'Fund interest',fund_fee:'Fund early fee',['bo'+'nd_in']:'Fund money in',['bo'+'nd_out']:'Fund paid back',['bo'+'nd_interest']:'Fund interest',['bo'+'nd_fee']:'Fund early fee'};
function ownerPool(){const fs=D.fs||{},L=D.led.filter(x=>lfilt==='all'||x.account===lfilt),lent=fs.outstanding||0,free=Math.max(0,fs.free||0),res=Math.max(0,(fs.pool||0)-(fs.free||0)),tot=lent+(fs.pool||0),pc=v=>tot?v*100/tot:0;
 return'<section class="hero"><div class="lb"><span>Total pool</span><span class="gl">Revenue '+fm(fs.revenue||0)+'</span></div>'+heroBig(tot)+'<div class="stack" role="img" aria-label="Lent '+fm(lent)+', reserved '+fm(res)+', free '+fm(free)+'"><i class="a" style="width:'+pc(lent)+'%"></i><i class="b" style="width:'+pc(res)+'%"></i></div><div class="ft"><span>Lent '+fm(lent)+'</span>'+(res?'<span>Reserved '+fm(res)+'</span>':'')+'<span>Free '+fm(free)+'</span></div></section>'+
  '<div class="tiles"><div class="tile"><span>Revenue</span><b>'+fm(fs.revenue||0)+'</b></div><div class="tile'+(overdueAmt()?' bad':'')+'"><span>At risk</span><b>'+fm(overdueAmt())+'</b></div><div class="tile"><span>Members</span><b>'+D.pr.filter(m=>m.role==='member').length+'</b></div></div>'+
  '<div class="card"><h2>Move money</h2><label class="f mt0 cn" for="pa">Amount</label><div class="amt"><span>₹</span><input id="pa" type="number" inputmode="decimal" placeholder="0"></div><div class="amtline"></div><div class="two"><button data-a="owner_cash" data-cf="1" data-k="topup">'+ic('plus',18)+'Top up</button><button class="sec2" data-a="owner_cash" data-cf="1" data-k="withdrawal">'+ic('minus',18)+'Withdraw</button></div><button class="ghost blk mt" data-a="owner_cash" data-cf="1" data-k="revenue_to_pool">'+ic('refresh',18)+'Revenue to pool</button><p class="help cn">These update your records only. The app cannot move real money.</p></div>'+
  fundPool()+sec('Ledger','<span class="chip">'+ic('lock',13)+'Insert-only</span>')+'<div class="seg">'+[['all','All'],['pool','Pool'],['revenue','Revenue']].map(([k,t])=>'<button data-lf="'+k+'" class="'+(lfilt===k?'on':'')+'" aria-pressed="'+(lfilt===k)+'">'+t+'</button>').join('')+'</div><div class="card">'+
  (L.map(x=>'<div class="tx">'+ibb(x.amount>=0?'down':'up',(x.amount>=0?'ok':'bad'))+'<div class="bd"><b>'+esc(LT[x.entry_type]||x.entry_type)+(x.member_id?' · '+esc(first(U(x.member_id).full_name)):'')+'</b><span class="mu sm">'+esc(x.account)+(x.loan_id?' · loan #'+x.loan_id:'')+' · '+fd(x.created_at)+'</span></div><div class="rt"><b class="'+(x.amount>=0?'pos':'neg')+'">'+(x.amount>=0?'In ':'Out ')+fm(Math.abs(x.amount))+'</b></div></div>').join('')||empty('No entries yet.','wallet'))+
  '<p class="help cn">Entries cannot be edited or deleted. Showing the latest 30.</p><div class="two"><button class="ghost" data-a="ledgerpdf">'+ic('download',18)+'Ledger PDF</button><button class="ghost" data-a="exportcsv">'+ic('download',18)+'CSV</button></div></div>'}
function ownerReports(){const fs=D.fs||{},op=D.loans.filter(l=>OPEN.includes(l.status)),cl=D.loans.filter(l=>l.status==='closed'),dis=D.loans.filter(l=>l.disbursed_at),tot=(fs.pool||0)+(fs.outstanding||0),
  rN=cl.length?R(cl.filter(l=>l.closed_on_time).length*100/cl.length):null,uN=tot>0?R((fs.outstanding||0)*100/tot):null,dN=dis.length?R(D.loans.filter(l=>l.status==='defaulted').length*100/dis.length):null,
  lateL=op.filter(l=>l.status!=='active'),avgL=lateL.length?R(lateL.reduce((s,l)=>s+Math.max(0,-dd(l.due_date)),0)/lateL.length):0;
 const kp=(v,t,c)=>'<div class="tile'+(c?' '+c:'')+'"><span>'+t+'</span><b>'+v+'</b></div>';
 const B=[['Current',op.filter(l=>l.status==='active')],['1–7 days late',lateL.filter(l=>l.status==='overdue'&&-dd(l.due_date)<=7)],['8+ days late',lateL.filter(l=>l.status==='overdue'&&-dd(l.due_date)>7)],['Defaulted',op.filter(l=>l.status==='defaulted')]].map(([k,ls])=>[k,ls.reduce((s,l)=>s+outP(l),0),ls.length]),bt=B.reduce((s,b)=>s+b[1],0)||1,cls=['a','b','c','d'];
 return'<div class="kpis mt">'+kp(rN===null?'–':rN+'%','On-time rate',rN!==null&&rN<95?'bad':'')+kp(dN===null?'–':dN+'%','Default rate',dN?'bad':'')+kp(uN===null?'–':uN+'%','Pool utilisation')+kp(avgL+' days','Avg days late')+kp(fm(fs.outstanding||0),'Outstanding')+kp(fm((fs.fees||0)+(fs.late_fees||0)),'Fee revenue')+'</div>'+
  sec('Ageing of money lent')+'<div class="card"><div class="stack" role="img" aria-label="'+B.map(b=>b[0]+' '+fm(b[1])).join(', ')+'">'+B.map((b,i)=>'<i class="'+cls[i]+'" style="width:'+b[1]*100/bt+'%"></i>').join('')+'</div><div class="lg">'+B.map((b,i)=>'<span><i class="k'+i+'"></i>'+b[0]+' '+fm(b[1])+'</span>').join('')+'</div>'+
  '<details class="mt"><summary>Show as table</summary><table><tr><th>Bucket</th><th class="n">Loans</th><th class="n">Amount</th></tr>'+B.map(b=>'<tr><td>'+b[0]+'</td><td class="n">'+b[2]+'</td><td class="n">'+fm(b[1])+'</td></tr>').join('')+'</table></details></div>'+
  sec('Member record')+'<div class="card"><div class="sc" tabindex="0" role="region" aria-label="Member record table"><table><tr><th>Member</th><th class="n">On time</th><th class="n">Limit</th><th class="n">Overdue</th></tr>'+D.pr.filter(m=>m.role==='member').map(m=>{const c=D.loans.filter(l=>l.member_id===m.id&&l.status==='closed'),ot=c.filter(l=>l.closed_on_time).length,o2=lateL.filter(l=>l.member_id===m.id).reduce((s,l)=>s+outP(l),0);return'<tr><td>'+esc(m.full_name)+'</td><td class="n">'+(c.length?ot+'/'+c.length:'–')+'</td><td class="n">'+fm(m.current_limit)+'</td><td class="n'+(o2?' neg':'')+'">'+fm(o2)+'</td></tr>'}).join('')+'</table></div></div>'+
  sec('At risk')+'<div class="card">'+(lateL.map(l=>'<div class="tx">'+ibb('alert','bad')+'<div class="bd"><b>'+esc(U(l.member_id).full_name)+'</b><span class="mu sm">'+fm(outP(l))+' unpaid · '+Math.max(0,-dd(l.due_date))+' days late · late fees '+fm(lfDue(l))+'</span></div>'+tg(l)+'</div>').join('')||empty('No overdue loans.','inbox'))+'</div>'}
const AUD=a=>{const x=a.details||{},id=esc(a.target_id);return({approve_loan:'You approved loan #'+id,reject_loan:'You declined or cancelled loan #'+id,mark_paid:'You marked loan #'+id+' as paid'+(x.utr?' (UTR '+esc(x.utr)+')':''),confirm_repayment:'You confirmed repayment #'+id,reject_repayment:'You rejected repayment #'+id,set_limit:'You changed a limit'+(x.old!=null?' '+fm(x.old)+' → '+fm(x.new):''),set_status:'You set '+esc((D.pr.find(p=>p.id===a.target_id)||{}).full_name||'a member')+' to '+esc(x.status||''),topup:'You topped up the pool by '+fm(x.amount),withdrawal:'You withdrew '+fm(x.amount),revenue_to_pool:'You moved '+fm(x.amount)+' of revenue to the pool',update_setting:'You changed '+esc(x.key||'a rule'),confirm_fund_payment:'You confirmed fund #'+id+' ('+fm(x.amount)+')',reject_fund_payment:'You rejected the payment for fund #'+id,mark_fund_payout_paid:'You paid '+fm(x.amount)+' fund '+esc(x.kind||'')+(x.utr?' (UTR '+esc(x.utr)+')':''),['confirm_bo'+'nd_payment']:'You confirmed fund #'+id+' ('+fm(x.amount)+')',['reject_bo'+'nd_payment']:'You rejected the payment for fund #'+id,['mark_bo'+'nd_payout_paid']:'You paid '+fm(x.amount)+' fund '+esc(x.kind||'')+(x.utr?' (UTR '+esc(x.utr)+')':'')})[a.action]||esc(a.action)+' '+esc(a.target_table||'')+' '+id};
function ownerSettings(){
 return sec('Rules')+settingsView()+sec('Housekeeping')+'<div class="card"><button class="lrow" data-a="daily_job" data-cf="1">'+ibb('bolt','in')+'<span>Run daily job now<br><small class="mu">Runs by itself at midnight IST</small></span></button><button class="lrow" data-a="exportcsv">'+ibb('download','gr')+'<span>Download CSV backup</span></button><div class="note bad">Backups contain personal data. Keep them private.</div></div>'+
  sec('Audit log')+'<div class="card">'+(D.au.map(a=>'<details class="hist"><summary>'+ibb('shield','gr')+'<div class="bd"><b>'+AUD(a)+'</b><span class="mu sm">'+fdt(a.created_at)+'</span></div></summary><pre class="mono sm raw">'+esc(JSON.stringify({action:a.action,target:a.target_table+' '+a.target_id,details:a.details}))+'</pre></details>').join('')||empty('Nothing yet.'))+'</div>'+
  sec('Security')+securityCard()}

// ---- shell: header, toast, notifications, nav, offline
const seenKey=()=>'emerger-nt:'+(me&&me.id),seen=()=>{try{return +localStorage.getItem(seenKey())||0}catch(e){return 0}};
const unread=()=>D&&me?D.nt.filter(n=>n.id>seen()).length:0;
function seenAll(){try{if(D&&D.nt.length)localStorage.setItem(seenKey(),Math.max(...D.nt.map(n=>n.id)))}catch(e){}}
let wasSeen=0;
function notifHtml(){if(!drawer||!D)return'';const td=ist(),isT=n=>new Date(n.created_at).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})===td,T=D.nt.filter(isT),E=D.nt.filter(n=>!isT(n));
 const it=n=>'<div class="it'+(n.id>wasSeen?' nw':'')+'">'+ibb('bell','in')+'<div><b>'+esc(n.title)+'</b><span>'+esc(n.body)+'</span><div class="mu sm">'+fdt(n.created_at)+'</div></div></div>';
 return'<div class="md" id="modal-nt" role="dialog" aria-modal="true" aria-labelledby="nt-t"><div class="sheet notif"><div class="grab"></div><div class="row sb nw mt0"><h2 id="nt-t">Notifications</h2><button class="txt" data-x="1">Close</button></div>'+(T.length?'<p class="grp">Today</p>'+T.map(it).join(''):'')+(E.length?'<p class="grp">Earlier</p>'+E.map(it).join(''):'')+(D.nt.length?'':empty('Nothing yet.','inbox'))+'</div></div>'}
function banner(){const z=$('banner-zone');
 z.innerHTML=busy?'<div class="bn l"><span class="spin"></span>Working…</div>':msg?'<div class="bn '+(mk==='s'?'s':mk==='i'?'i':'e')+'" role="'+(mk==='e'?'alert':'status')+'">'+ic(mk==='s'?'check':mk==='i'?'info':'alert',20)+'<span>'+(mk==='e'&&srv?'<b>Couldn\'t complete that</b>'+esc(msg)+'<small>Nothing was changed.</small>':esc(msg))+'</span></div>':'';
 clearTimeout(clr);if(msg&&!busy){const m0=msg;clr=setTimeout(()=>{if(msg===m0){msg='';banner()}},mk==='e'?12000:mk==='s'?4000:7000)}}
function offHtml(){return off?'<div class="offbar">You\'re offline. Showing saved data. Money actions are paused.</div>':backOn?'<div class="offbar on">Back online</div>':''}
function barDraw(){$('offbar').innerHTML=offHtml()+(upd?'<div class="w"><button class="updbar" data-reload="1">'+ic('refresh',18)+'New version ready, tap to refresh</button></div>':'')}
addEventListener('offline',()=>{off=true;barDraw()});
addEventListener('online',()=>{off=false;backOn=true;barDraw();setTimeout(()=>{backOn=false;barDraw()},3000);if(me)load()});
document.addEventListener('visibilitychange',()=>document.body.classList.toggle('hid',document.hidden&&!!me));
function navHtml(){if(!me||locked||!D||!me.mobile)return'';const T=me.role==='owner'?OT:MT,n=inboxN();
 const bd=me.role==='owner'?{}:tabDots();
 return'<div class="in">'+T.map(([k,t,i])=>'<button data-t="'+k+'" class="'+(k===tab?'on':'')+'"'+(k===tab?' aria-current="page"':'')+'>'+ic(i,24)+t+(k==='inbox'&&n?'<span class="dot">'+n+'</span>':'')+(bd[k]?'<span class="dot pip" role="img" aria-label="'+bd[k]+'"></span>':'')+'</button>').join('')+'</div>'}
function tabDots(){const l=myLive(),o={};
 if(l&&(l.status==='awaiting_signature'||l.status!=='active'&&OPEN.includes(l.status)||l.status==='active'&&dd(l.due_date)<=3))o.loans='Needs you';
 if((D.funds||[]).some(f=>f.member_id===me.id&&f.status==='awaiting_confirmation'))o.save='Waiting on the owner';
 if(typeof payPending==='function'&&payPending().length)o.pay='Payment to confirm';return o}
function cfHtml(){if(!cf)return'';const dat=Object.entries(cf.d).filter(([k])=>!['cf','ok','need'].includes(k)).map(([k,v])=>' data-'+k.replace(/[A-Z]/g,c=>'-'+c.toLowerCase())+'="'+esc(v)+'"').join('');
 return'<div class="md" id="modal-cf" role="dialog" aria-modal="true" aria-labelledby="cf-t"><div class="sheet"><div class="grab"></div><h2 id="cf-t">'+cf.t+'</h2>'+cf.b+'<div class="two"><button class="ghost" data-x="1">'+(cf.no||'Cancel')+'</button><button class="'+(cf.bad?'bad':'')+'"'+dat+' data-ok="1">'+cf.ok+'</button></div></div></div>'}
let lastModals='';
function renderModals(){const h=modalsHtml()+cfHtml()+notifHtml()+(feesSheet?feesHtml():'')+(typeof payResultHtml==='function'?payResultHtml():'');if(h!==lastModals){lastModals=h;$('modals').innerHTML=h}}
function snapshot(){const s={},a=document.activeElement,ds=[...document.querySelectorAll('#app details')];document.querySelectorAll('#app input[id]').forEach(i=>{s[i.id]=i.type==='checkbox'?i.checked:i.value});return{s,f:a&&a.id&&$('app').contains(a)?a.id:null,o:ds.map((x,i)=>x.open?i:-1).filter(i=>i>=0),t:tab}}
let fresh=false;
function restore(x){if(!fresh)for(const k in x.s){const i=$(k);if(!i)continue;if(i.type==='checkbox')i.checked=x.s[k];else if(i.value!==x.s[k])i.value=x.s[k]}fresh=false;if(x.t===tab){const ds=[...document.querySelectorAll('#app details')];x.o.forEach(k=>{if(ds[k])ds[k].open=true})}if(x.f&&$(x.f))try{$(x.f).focus()}catch(e){}}
function skel(){return'<div class="skw"><div class="sk h"></div><div class="sk c"></div><div class="sk c"></div></div>'}
function draw(){
 if(!sb)return;const sp=$('agr')?$('agr').scrollTop:0,snap=snapshot();
 const ready=!!(me&&me.mobile&&!locked),authScreen=!me||!me.mobile;
 $('top').hidden=!ready;document.body.classList.toggle('auth',authScreen);document.body.classList.toggle('owner',!!(me&&me.role==='owner'));
 if(ready){$('avw').innerHTML=tab==='profile'?'<button class="cb" data-t="'+(me.role==='owner'?'inbox':'dash')+'" aria-label="Back">'+ic('back',22)+'</button>':'';$('hs').textContent='EMerger'+(me.role==='owner'?' · Owner':'');$('hn').textContent=TITLE[tab]||'';
  $('bell').innerHTML=ic('bell',22)+'<span id="bellc" class="dot" hidden></span>';$('pinb').innerHTML=av(me.full_name,'sm');$('pinb').setAttribute('aria-label',ini(me.full_name)+', open profile')}
 $('bell').hidden=!(ready&&D);$('pinb').hidden=!ready;
 if(!drawer)wasSeen=seen();const u=ready&&D?(drawer?0:unread()):0;if($('bellc')){$('bellc').hidden=!u;$('bellc').textContent=u>9?'9+':u;$('bell').setAttribute('aria-label','Notifications'+(u?', '+u+' unread':''))}
 let v;
 if(!me)v=hasUser?joinView():loginView();
 else if(!me.mobile)v=mobView();
 else v=locked?'':!D?skel():me.role==='owner'?ownerView():memberView();
 banner();barDraw();
 $('app').innerHTML=v;restore(snap);gate();
 const nv=navHtml();$('nav').innerHTML=nv;document.body.classList.toggle('nonav',!nv);
 renderModals();
 if($('agr')){$('agr').scrollTop=sp;agrCheck()}
 if(typeof payAfterDraw==='function')payAfterDraw()}
// start once every script (extras.js, fund.js) has loaded
if(document.readyState==='loading')addEventListener('DOMContentLoaded',boot);else setTimeout(boot,0);

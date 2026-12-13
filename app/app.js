const $=i=>document.getElementById(i),R=Math.round;
const fm=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
const P=i=>R((parseFloat($(i)&&$(i).value)||0)*100);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const NM={pending_owner_approval:'Pending approval',queued:'Queued',awaiting_signature:'Awaiting signature',awaiting_payout:'Awaiting payout',active:'Active',overdue:'Overdue',defaulted:'Defaulted',closed:'Closed',rejected:'Rejected',cancelled:'Cancelled',expired:'Expired'};
const LIVE=['pending_owner_approval','queued','awaiting_signature','awaiting_payout','active','overdue','defaulted'],OPEN=['active','overdue','defaulted'],PAST=['closed','rejected','cancelled','expired'];
let sb,isOwnerMail=false,me=null,D=null,hasUser=false,tab=null,msg='',mk='e',busy=false,tm,booted=false,drawer=false,lfilt='all',clr;
const ist=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const dd=d=>Math.round((Date.parse(d)-Date.parse(ist()))/864e5);
const U=id=>(D.pr.find(u=>u.id===id)||{full_name:'?',upi_id:''});
const outP=l=>l.principal-D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed').reduce((s,r)=>s+r.principal_paid,0);
const lfDue=l=>D.lf.filter(f=>f.loan_id===l.id).reduce((s,f)=>s+f.amount,0)-l.late_fee_paid;
const fee=a=>R(a*D.set.fee_rate_bps/10000);
const upi=(pa,pn,a,n)=>'upi://pay?pa='+encodeURIComponent(pa).replace('%40','@')+'&pn='+encodeURIComponent(pn)+(a?'&am='+(a/100).toFixed(2):'')+'&cu=INR&tn='+encodeURIComponent((n||'Emerger Loan').slice(0,40));
const MT=[['home','Home','home'],['history','History','history'],['profile','Profile','user']],OT=[['inbox','Inbox','inbox'],['pool','Pool','wallet'],['members','Members','users'],['reports','Reports','chart'],['settings','Settings','gear']];

async function boot(){
 if(!window.CFG||CFG.url.includes('YOUR-PROJECT')){$('app').innerHTML='<div class="bn e">Open <code>app/config.js</code> and paste your Supabase URL and anon key.</div>';return}
 sb=supabase.createClient(CFG.url,CFG.key,{auth:{flowType:'pkce'}});
 sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'){me=null;D=null;hasUser=false;tab=null;drawer=false;draw()}});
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
 if(me){tab=me.role==='owner'?'inbox':'home';if(hasPin())locked=true;await load();if(!booted){booted=true;sb.channel('live').on('postgres_changes',{event:'*',schema:'public'},()=>{clearTimeout(tm);tm=setTimeout(load,400)}).subscribe()}}
 draw();
}
async function load(){
 const q=(t,o)=>{let x=sb.from(t).select('*');return o?x.order(o,{ascending:false}):x};
 const [lo,re,lf,pr,nt,se,lh]=await Promise.all([q('loans','id'),q('repayments','id'),q('late_fees'),q('profiles'),sb.from('notifications').select('*').order('id',{ascending:false}).limit(20),q('settings'),sb.from('limit_history').select('*').order('id',{ascending:false}).limit(30)]);
 D={loans:lo.data||[],reps:re.data||[],lf:lf.data||[],pr:pr.data||[],nt:nt.data||[],lh:lh.data||[],set:Object.fromEntries((se.data||[]).map(s=>[s.key,+s.value]))};
 if(me.role==='owner'){
  const [le,au,iv,fs]=await Promise.all([sb.from('ledger_entries').select('*').order('id',{ascending:false}).limit(30),sb.from('audit_log').select('*').order('id',{ascending:false}).limit(30),q('invites','created_at'),sb.rpc('fund_summary')]);
  D.led=le.data||[];D.au=au.data||[];D.iv=iv.data||[];D.fs=fs.data;
 }
 D.owner=(await sb.rpc('owner_info')).data||{};
 if(!busy)draw();
}
const ARGS={
 request_loan:()=>({amt:P('amt')}),cancel_loan:d=>({lid:+d.id}),
 approve_loan:d=>({lid:+d.id}),reject_loan:d=>({lid:+d.id}),queue_move:d=>({lid:+d.id,dir:+d.dir}),
 mark_paid:d=>({lid:+d.id,utr:($('u'+d.id).value||'').trim()}),submit_repayment:d=>({lid:+d.id,pa:payStep?payStep.amt:P('ra'),utr:($('utr').value||'').trim()}),
 confirm_repayment:d=>({rid:+d.id}),reject_repayment:d=>({rid:+d.id}),owner_cash:d=>({kind:d.k,amt:P('pa')}),
 set_limit:d=>({mid:d.id,amt:P('lm'+d.id)}),set_status:d=>({mid:d.id,st:d.v}),create_invite:()=>({}),daily_job:()=>({}),update_setting:d=>({k:d.k,v:Math.round(parseFloat($('s_'+d.k).value)*(+d.div))})};
const OK={request_loan:'Request sent to the owner.',create_invite:'Invite code created.',daily_job:'Daily job ran.',update_setting:'Setting saved.',approve_loan:'Approved.',reject_loan:'Rejected.',mark_paid:'Marked as paid.',confirm_repayment:'Repayment confirmed.',reject_repayment:'Repayment rejected.',owner_cash:'Pool updated.',set_limit:'Limit updated.',set_status:'Member updated.',cancel_loan:'Request cancelled.'};
const ACT={
 async google(){const {error}=await sb.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}});
  if(error)msg=error.message},
 async join(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('join_app',{ic:$('ic').value.trim(),nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async claim(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('claim_owner',{nm:$('nm').value.trim(),upi:$('up').value.trim(),mob});
  if(error)msg=error.message;else{msg='';await enter()}},
 async setmob(){const mob=mobile();if(!mob)return;const {error}=await sb.rpc('set_my_mobile',{mob});if(error)msg=error.message;else{msg='';await enter()}},
 async logout(){await sb.auth.signOut()},
 bell(){drawer=!drawer;if(drawer)seenAll()},
 lockbtn(){if(hasPin()){locked=true;drawer=false}else{showPin=true;drawer=false;tab=me.role==='owner'?'settings':'profile';msg='Set a PIN below to use the lock.';mk='i'}},
};
function mobile(){const m=($('mob').value||'').replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');if(!/^[6-9]\d{9}$/.test(m)){msg='Enter a valid 10 digit Indian mobile number.';return null}return m}
document.addEventListener('click',async e=>{
 const t=e.target.closest('[data-t]');if(t){tab=t.dataset.t;drawer=false;window.scrollTo(0,0);draw();return}
 const bz=e.target.closest('#banner-zone .bn');if(bz){msg='';banner();return}
 const go=e.target.closest('[data-go]');if(go){const el=go.dataset.go.split(',').map($).find(Boolean);if(el){el.scrollIntoView({behavior:'smooth',block:'center'});if(el.focus)setTimeout(()=>el.focus({preventScroll:true}),350)}else{msg=go.dataset.none||'Not available right now.';mk='i';banner()}return}
 const ch=e.target.closest('[data-chip]');if(ch){$('amt').value=ch.dataset.chip;prev();return}
 const lf=e.target.closest('[data-lf]');if(lf){lfilt=lf.dataset.lf;draw();return}
 const pf=e.target.closest('[data-pdf]');if(pf){e.preventDefault();makePdf(pf.dataset.pdf,pf.dataset.id);return}
 const b=e.target.closest('[data-a]');if(!b)return;const d=b.dataset;b.disabled=true;msg='';mk='e';busy=true;banner();
 try{
  const f=ACT[d.a]||ACT2[d.a];
  if(f)await f(d);
  else{
   const {error}=await sb.rpc(d.a,ARGS[d.a](d));msg=error?error.message:(OK[d.a]||'');mk=error?'e':'s';
   if(!error&&d.a==='submit_repayment'){payStep=null;msg='Repayment submitted. The owner will confirm it.'}
   if(!error&&d.a==='create_invite')tab='members';
   await load()}
 }finally{busy=false;b.disabled=false}
 fresh=mk==='s'||!msg;draw()});
document.addEventListener('input',e=>{const i=e.target.id;if(i==='amt')prev();else if(i==='ra')prevR();});
function prev(){const a=P('amt'),f=fee(a);$('pv').textContent=!a?'Enter an amount to see the fee and what you receive':'Fee '+fm(f)+' • You receive '+fm(a-f)+' • You owe '+fm(a)+' • due in '+D.set.term_days+' days'}
function prevR(){const a=P('ra'),l=D.loans.find(x=>x.member_id===me.id&&OPEN.includes(x.status));if(l&&$('pr'))$('pr').textContent='Pay '+fm(a+lfDue(l))+' = '+fm(a)+' principal'+(lfDue(l)?' + '+fm(lfDue(l))+' late fees':'')+' (no repayment fee)'}
const SC={pending_owner_approval:'wa',queued:'wa',awaiting_signature:'in',awaiting_payout:'in',active:'ok',overdue:'bad',defaulted:'bad'};
const tg=l=>'<span class="chip '+(SC[l.status]||'')+'">'+NM[l.status].toUpperCase()+'</span>';
const kv=(a,b,c)=>'<div class="kv'+(c?' '+c:'')+'"><span>'+a+'</span><b>'+b+'</b></div>';
const onTime=mid=>{const c=D.loans.filter(l=>l.member_id===mid&&l.status==='closed');return c.length?c.filter(l=>l.closed_on_time).length+'/'+c.length+' on time':'no closed loans yet'};
const STEP=['Request','Approval','Signature','Payout','Repayment'],stepIx=l=>({pending_owner_approval:1,queued:1,awaiting_signature:2,awaiting_payout:3,active:4,overdue:4,defaulted:4,closed:5})[l.status]??1;
const steps=l=>{const k=stepIx(l);return'<div class="steps">'+STEP.map((t,i)=>'<div class="st'+(i<k?' done':i===k?' now':'')+'"><i>'+(i<k?ic('check',14):i+1)+'</i><span>'+t+'</span></div>').join('')+'</div>'};
const sec=(t,r)=>'<div class="sec"><h2>'+t+'</h2>'+(r||'')+'</div>';
const empty=t=>'<div class="empty">'+t+'</div>';
const GG='<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>';

// ---- sign-in and onboarding
const splash=(t,sub,body)=>'<div class="splash"><div class="top"><div class="logo">E</div><h1>'+t+'</h1><p>'+sub+'</p></div><div class="pnl">'+body+'</div></div>';
function loginView(){return splash('Emerger Loan','A private lending circle for people you trust.','<div class="feat">'+ibb('shield')+'<div><b>No passwords</b><span>Sign in securely with your Google account</span></div></div><div class="feat">'+ibb('wallet','ok')+'<div><b>Clear, simple terms</b><span>Know what you receive and what you owe</span></div></div><div class="feat">'+ibb('file','in')+'<div><b>Signed agreements</b><span>Read and e-sign every loan in the app</span></div></div><button class="gbtn blk" style="margin-top:18px" data-a="google">'+GG+'Continue with Google</button><p class="mu sm cn" style="margin:14px 0 0">New members join with an invite code from the owner.</p>')}
const fld=(i,l,x)=>'<label class="f" for="'+i+'">'+l+'</label><input id="'+i+'" placeholder="'+l+'"'+(x||'')+'>';
function mobView(){return splash('One last step','Add your mobile number to continue.','<p class="mu" style="margin:0">Your mobile number is your unique ID in the app. It cannot be shared with another account.</p>'+fld('mob','10-Digit Indian Mobile Number',' type="tel" inputmode="numeric" autocomplete="tel"')+'<button class="blk" style="margin-top:18px" data-a="setmob">Save &amp; Continue</button><button class="ghost blk" style="margin-top:10px" data-a="logout">Log out</button>')}
function joinView(){const ow=isOwnerMail;
 return splash(ow?'Owner setup':'Join the circle',ow?'This Google account is the owner account.':'You need a 7-day invite code from the owner.','<p class="mu sm" style="margin:0">Your mobile number is your unique ID in the app and cannot be shared with another account.</p>'+(ow?'':fld('ic','Invite Code',' autocapitalize="characters"'))+fld('nm','Full Name',' autocomplete="name"')+fld('mob','10-Digit Mobile Number',' type="tel" inputmode="numeric" autocomplete="tel"')+fld('up','Your UPI ID',' autocapitalize="none"')+'<button class="blk" style="margin-top:18px" data-a="'+(ow?'claim':'join')+'">'+(ow?'Claim Owner &amp; Open Pool':'Join Circle')+'</button><button class="ghost blk" style="margin-top:10px" data-a="logout">Use another account</button>')}

// ---- member
function memberView(){return tab==='history'?memberHistory():tab==='profile'?memberProfile():memberHome()}
const qa=(i,t,go,none)=>'<button type="button" class="qa" data-go="'+go+'" data-none="'+esc(none)+'">'+ibb(i)+t+'</button>',tqa=(i,t,k)=>'<button type="button" class="qa" data-t="'+k+'">'+ibb(i,'in')+t+'</button>';
function cashForm(){const m=me,ap=Math.floor(m.current_limit*D.set.auto_approve_pct/10000);
 return'<div class="card"><h2>Borrow</h2><p class="mu sm" style="margin:2px 0 0">Min '+fm(D.set.min_loan)+' · up to '+D.set.auto_approve_pct+'% of your limit is approved instantly</p><div class="amt"><span>₹</span><input id="amt" type="number" inputmode="decimal" placeholder="0" aria-label="Amount in rupees"></div><div class="chips"><button type="button" data-chip="'+D.set.min_loan/100+'">Min</button><button type="button" data-chip="'+ap+'">'+D.set.auto_approve_pct+'% Auto-Approve</button><button type="button" data-chip="'+m.current_limit/100+'">Max</button></div><div class="info cn" id="pv">Enter an amount to see the fee and what you receive</div><button class="blk" data-a="request_loan">Continue</button></div>'}
function loanCard(l){const oP=outP(l),lf=lfDue(l),days=dd(l.due_date),late=days<0,paid=l.principal-oP,pc=R(paid*100/l.principal),pend=D.reps.find(r=>r.loan_id===l.id&&r.status==='pending');
 return'<div class="card">'+steps(l)+'<div class="lh"><div><span class="mu sm">Remaining to pay</span><div class="big">'+fm(oP+lf)+'</div></div><span class="duep'+(late?' bad':'')+'">'+ic(late?'alert':'history',14)+(days>=0?days+' days left':-days+' days late')+'</span></div><div class="bar g"><i style="width:'+pc+'%"></i></div><div class="row sb sm mu" style="margin:0"><span>Paid '+fm(paid)+'</span><span>of '+fm(l.principal)+'</span></div><div class="box">'+kv('Loan','#'+l.id+' '+tg(l))+kv('Due date',esc(l.due_date||''))+kv('Original principal',fm(l.principal))+kv('Accrued late fees',fm(lf))+kv('Total remaining due',fm(oP+lf),'tot')+'</div><p class="mu sm" style="margin:0">Processing fee '+fm(l.disbursal_fee)+' was taken at payout and is included in the principal. <a class="l" href="#" data-pdf="agreement" data-id="'+l.id+'">Agreement PDF</a></p>'+
  (pend?'<div class="note">Repayment Pending Owner Confirmation<div class="sm" style="font-weight:500">'+fm(pend.total_paid)+' · UTR '+esc(pend.utr)+'</div></div>':repayBox(l,oP))+'</div>'}
function liveCard(l){let b='<div class="box">'+kv('Loan','#'+l.id+' '+tg(l))+kv('Principal',fm(l.principal))+kv('Processing fee',fm(l.disbursal_fee))+kv('You receive',fm(l.principal-l.disbursal_fee),'tot')+'</div>';
 if(l.status==='awaiting_signature')b+=signBox(l)+'<button class="ghost blk" style="margin-top:10px" data-a="cancel_loan" data-id="'+l.id+'">Cancel Request</button>';
 if(['pending_owner_approval','queued'].includes(l.status))b+='<div class="info">'+(l.status==='queued'?'The pool is short. Your request is queued and expires '+new Date(l.queue_expires_at).toLocaleDateString()+'.':'The owner will review your request. You will get a notification.')+'</div><button class="ghost blk" data-a="cancel_loan" data-id="'+l.id+'">Cancel Request</button>';
 if(l.status==='awaiting_payout')b+='<div class="info">Signed. The owner will send the payout.</div>';
 return'<div class="card">'+steps(l)+b+'</div>'}
function memberHome(){
 const m=me,h=D.loans.filter(l=>l.member_id===m.id),l=h.find(x=>LIVE.includes(x.status));let o='';
 const used=h.filter(x=>LIVE.includes(x.status)).reduce((s,x)=>s+(OPEN.includes(x.status)?outP(x):x.principal),0),avail=Math.max(0,m.current_limit-used),pc=m.current_limit?Math.min(100,R(used*100/m.current_limit)):0;
 o+='<section class="hero"><div class="lb"><span>Available credit</span>'+(m.status!=='active'?'<span class="chip wa">'+esc(m.status.toUpperCase())+'</span>':'<span class="gl">Limit '+fm(m.current_limit)+'</span>')+'</div><div class="big">'+fm(avail)+'</div><div class="meter"><i style="width:'+pc+'%"></i></div><div class="ft"><span>In use '+fm(used)+'</span><span>Close on time to unlock +'+fm(D.set.limit_step)+'</span></div></section>';
 o+='<div class="qas">'+qa('up','Borrow','amt','Finish your current request first.')+qa('down','Repay','ra,utr','You have nothing to repay right now.')+tqa('history','History','history')+tqa('user','Profile','profile')+'</div>';
 if(!l&&m.status==='pending')o+='<div class="card"><h2>Waiting for approval</h2><p class="mu" style="margin:6px 0 0">The owner has to approve your account before you can borrow. You will get a notification.</p></div>';
 else if(!l)o+=cashForm();
 else if(OPEN.includes(l.status))o+=loanCard(l);
 else o+=liveCard(l);
 return o}
function memberHistory(){
 const past=D.loans.filter(l=>l.member_id===me.id&&PAST.includes(l.status));
 return sec('History')+(past.map(l=>{const rs=D.reps.filter(r=>r.loan_id===l.id&&r.status==='confirmed'),[i,c]=l.status==='closed'?(l.closed_on_time?['check','ok']:['alert','wa']):['x','gr'];
  return'<div class="card"><div class="tx" style="padding-top:0">'+ibb(i,c+' sm')+'<div class="bd"><b>Loan #'+l.id+'</b><span class="mu sm">'+new Date(l.created_at).toLocaleDateString()+(l.status==='closed'?' · '+(l.closed_on_time?'paid on time':'paid late'):'')+'</span></div><div class="rt"><b>'+fm(l.principal)+'</b>'+tg(l)+'</div></div><div class="box">'+kv('Processing fee',fm(l.disbursal_fee))+kv('Late fees paid',fm(l.late_fee_paid))+'</div><div class="row">'+(l.signed_at?'<button class="soft cp" data-pdf="agreement" data-id="'+l.id+'">'+ic('file',16)+'Agreement PDF</button>':'')+rs.map(r=>'<button class="soft cp" data-pdf="receipt" data-id="'+r.id+'">'+ic('file',16)+'Receipt PDF'+(rs.length>1?' #'+r.id:'')+'</button>').join('')+'</div></div>'}).join('')||'<div class="card">'+empty('No past loans yet.')+'</div>')+
  '<div class="card"><div class="row nw" style="margin:0">'+ibb('file','in')+'<div style="flex:1"><b>Account statement</b><div class="mu sm">All your loans and repayments in one PDF</div></div><button class="soft cp" data-pdf="statement" data-id="'+me.id+'">Download</button></div></div>'}
function memberProfile(){const lh=D.lh.filter(x=>x.member_id===me.id);
 return'<div class="card cn" style="margin-top:6px">'+av(me.full_name,'lg')+'<h2 style="margin-top:10px;font-size:1.2rem">'+esc(me.full_name)+'</h2><span class="mu sm">'+esc(me.email||'')+'</span></div><div class="card"><h3>Details</h3>'+kv('Mobile',esc(me.mobile||''))+kv('UPI ID',esc(me.upi_id))+kv('Credit limit',fm(me.current_limit))+'</div><div class="card"><h3>Limit growth</h3>'+(lh.map(x=>'<div class="tx">'+ibb('trend','ok sm')+'<div class="bd"><b>'+fm(x.old_limit)+' → '+fm(x.new_limit)+'</b><span class="mu sm">'+esc(x.reason||'')+' · '+new Date(x.created_at).toLocaleDateString()+'</span></div></div>').join('')||empty('No changes yet. Your limit grows when you close a loan on time.'))+'</div>'+securityCard()}
function securityCard(){return(showPin?pinCard():'')+'<div class="card"><h3>Security &amp; account</h3><button class="lrow" data-a="pinui">'+ibb('shield','in sm')+'<span>'+(hasPin()?'Set / Change PIN Lock':'Set PIN Lock')+'</span></button><button class="lrow" data-a="lockbtn">'+ibb('lock','gr sm')+'<span>Lock App Now</span></button><button class="lrow bad" data-a="logout">'+ibb('out','bad sm')+'<span>Sign Out</span></button></div>'}

// ---- owner
function ownerView(){return({inbox:ownerInbox,pool:ownerPool,members:ownerMembers,reports:ownerReports,settings:ownerSettings})[tab||'inbox']()}
const inboxN=()=>D.loans.filter(l=>['pending_owner_approval','awaiting_payout'].includes(l.status)).length+D.reps.filter(r=>r.status==='pending').length;
const it=(name,sub,right,body)=>'<div class="item"><div class="top">'+av(name,'sm')+'<div class="bd"><b>'+esc(name)+'</b><span class="mu sm">'+sub+'</span></div><div class="rt">'+(right||'')+'</div></div>'+(body||'')+'</div>';
function payRow(l){const m=U(l.member_id),a=l.principal-l.disbursal_fee,u=upi(m.upi_id,m.full_name,a,'Emerger loan #'+l.id);
 return it(m.full_name,'Loan #'+l.id+' · '+esc(m.upi_id),'<b style="font-size:1.1rem">'+fm(a)+'</b>','<div class="box">'+kv('Principal',fm(l.principal))+kv('Fee deducted',fm(l.disbursal_fee))+kv('Net payout',fm(a),'tot')+'</div><a class="btn ok blk" href="'+u+'">'+ic('send',18)+'Pay Member in UPI App</a><div class="row">'+cpBtn(m.upi_id,'Copy UPI')+cpBtn((a/100).toFixed(2),'Copy Amount')+'</div><details><summary>'+ic('qr',18)+'Show QR code</summary>'+qr(u)+'</details><div class="row nw"><input id="u'+l.id+'" placeholder="12-digit UTR" inputmode="numeric"><button class="ok" data-a="mark_paid" data-id="'+l.id+'">Mark as Paid</button></div><a class="l sm" href="#" data-pdf="agreement" data-id="'+l.id+'">Signed agreement (PDF)</a>'+(m.status!=='active'?'<div class="note">This member is '+esc(m.status)+'. Do not pay out; cancel the loan instead.</div>':'')+'<button class="ghost blk" style="margin-top:10px" data-a="reject_loan" data-id="'+l.id+'">Cancel Loan (not paid)</button>')}
function ownerInbox(){
 const ls=s=>D.loans.filter(l=>l.status===s),fs=D.fs||{},cs=ls('awaiting_payout'),ap=ls('pending_owner_approval'),rp=D.reps.filter(r=>r.status==='pending'),n=cs.length+ap.length+rp.length;
 let o='<section class="hero"><div class="lb"><span>Needs your attention</span><span class="gl">Free cash '+fm(fs.free||0)+'</span></div><div class="big">'+(n?n+' to do':'All clear')+'</div><div class="stats s3"><div><span>Approvals</span><b>'+ap.length+'</b></div><div><span>Payouts</span><b>'+cs.length+'</b></div><div><span>Confirm</span><b>'+rp.length+'</b></div></div></section>';
 o+=sec('Awaiting payout',cs.length?'<span class="chip in">'+cs.length+'</span>':'')+'<div class="card"><div class="info" style="margin-top:0">Check the payee name your UPI app shows matches the member before you pay. If your bank blocks the payment link, copy the UPI ID and amount, or share the QR, and pay from your payment app.</div>'+(cs.map(payRow).join('')||empty('Nothing to pay out'))+'</div>';
 o+=sec('Loan approvals',ap.length?'<span class="chip wa">'+ap.length+'</span>':'')+'<div class="card">'+(ap.map(l=>{const m=U(l.member_id);return it(m.full_name,'Limit '+fm(m.current_limit||0)+' · '+onTime(l.member_id),'<b style="font-size:1.1rem">'+fm(l.principal)+'</b>','<div class="row nw"><button class="ok" style="flex:1" data-a="approve_loan" data-id="'+l.id+'">Approve</button><button class="bad" style="flex:1" data-a="reject_loan" data-id="'+l.id+'">Reject</button></div>')}).join('')||empty('Nothing pending'))+'</div>';
 o+=sec('Repayments to confirm',rp.length?'<span class="chip wa">'+rp.length+'</span>':'')+'<div class="card"><div class="info" style="margin-top:0">Before confirming, check the amount, sender and UTR in your bank or UPI app.</div>'+(rp.map(r=>it(U(r.member_id).full_name,new Date(r.created_at).toLocaleString(),'<b style="font-size:1.1rem">'+fm(r.total_paid)+'</b>','<div class="box">'+kv('Principal',fm(r.principal_paid))+(r.fee?kv('Fee',fm(r.fee)):'')+(r.late_fee_paid?kv('Late fees',fm(r.late_fee_paid)):'')+kv('UTR',esc(r.utr))+'</div><div class="row">'+cpBtn(r.utr,'Copy UTR')+'</div><div class="row nw"><button class="ok" style="flex:1" data-a="confirm_repayment" data-id="'+r.id+'">Confirm Repayment</button><button class="bad" style="flex:1" data-a="reject_repayment" data-id="'+r.id+'">Reject UTR</button></div>')).join('')||empty('None'))+'</div>';
 const q=ls('queued').sort((a,b)=>a.queue_position-b.queue_position);
 o+=sec('Queue')+'<div class="card">'+(q.map(l=>'<div class="tx">'+av(U(l.member_id).full_name,'sm')+'<div class="bd"><b>'+esc(U(l.member_id).full_name)+'</b><span class="mu sm">'+fm(l.principal)+' · expires in '+Math.max(0,Math.ceil((Date.parse(l.queue_expires_at)-Date.now())/864e5))+'d</span></div><button class="ghost cp" data-a="queue_move" data-dir="-1" data-id="'+l.id+'" aria-label="Move up">'+ic('up',16)+'</button><button class="ghost cp" data-a="queue_move" data-dir="1" data-id="'+l.id+'" aria-label="Move down">'+ic('down',16)+'</button></div>').join('')||empty('Empty'))+'<p class="mu sm" style="margin:8px 0 0">Free pool: '+fm(fs.free||0)+'</p></div>';
 return o}
function ownerPool(){const fs=D.fs||{},L=D.led.filter(x=>lfilt==='all'||x.account===lfilt),cap=(fs.pool||0)+(fs.outstanding||0);
 return'<section class="hero"><div class="lb"><span>Total Pool Capital</span><span class="gl">Pool</span></div><div class="big">'+fm(cap)+'</div><div class="stats"><div><span>Free Available Cash</span><b>'+fm(fs.free||0)+'</b></div><div><span>Total Fee Revenue</span><b>'+fm(fs.revenue||0)+'</b></div></div></section>'+
  '<div class="card"><h2>Cash management</h2><div class="amt"><span>₹</span><input id="pa" type="number" inputmode="decimal" placeholder="0" aria-label="Amount in rupees"></div><div class="row nw"><button class="ok" style="flex:1" data-a="owner_cash" data-k="topup">'+ic('plus',18)+'Top Up</button><button class="ghost" style="flex:1" data-a="owner_cash" data-k="withdrawal">'+ic('minus',18)+'Withdraw</button></div><button class="soft blk" data-a="owner_cash" data-k="revenue_to_pool">'+ic('refresh',18)+'Revenue to Pool</button><p class="mu sm cn" style="margin:12px 0 0">Top up and withdraw only update your records. The app cannot move real money.</p></div>'+
  sec('Ledger')+'<div class="card"><div class="pills">'+[['all','All'],['pool','Pool'],['revenue','Revenue']].map(([k,t])=>'<button data-lf="'+k+'" class="'+(lfilt===k?'on':'')+'">'+t+'</button>').join('')+'</div>'+(L.map(x=>'<div class="tx">'+ibb(x.amount>=0?'down':'up',(x.amount>=0?'ok':'bad')+' sm')+'<div class="bd"><b>'+esc(x.entry_type.replace(/_/g,' '))+'</b><span class="mu sm">'+esc(x.account)+(x.loan_id?' · loan #'+x.loan_id:'')+(x.note?' · '+esc(x.note):'')+' · '+new Date(x.created_at).toLocaleDateString()+'</span></div><div class="rt"><b class="'+(x.amount>=0?'pos':'neg')+'">'+(x.amount>=0?'+':'-')+fm(Math.abs(x.amount))+'</b></div></div>').join('')||empty('No entries'))+'<p class="mu sm cn" style="margin:8px 0 0">Insert-only: entries can never be edited.</p></div>'}
function ownerMembers(){const ms=D.pr.filter(m=>m.role==='member'),act=(D.iv||[]).find(i=>i.status==='open'&&Date.parse(i.expires_at)>Date.now());
 return sec('Invite a member')+'<div class="card"><button class="blk" data-a="create_invite">'+ic('plus',18)+'Generate 7-Day Invite Code</button>'+(act?'<div class="code"><b>'+esc(act.code)+'</b><div class="mu sm">expires '+new Date(act.expires_at).toLocaleDateString()+'</div></div><div class="row nw">'+cpBtn(act.code,'Copy Code')+'<button type="button" class="soft cp" data-shtxt="'+esc('Join my Emerger Loan circle. Sign in with Google and use invite code '+act.code+' (valid 7 days).')+'">'+ic('share',16)+'Share Invite</button></div>':'')+'<p class="mu sm" style="margin:12px 0 0">Recent codes: '+((D.iv||[]).slice(0,5).map(i=>esc(i.code)+' ('+esc(i.status)+')').join(', ')||'none')+'</p></div>'+
  sec('Members',ms.length?'<span class="chip in">'+ms.length+'</span>':'')+(ms.map(m=>{const ll=D.loans.find(l=>l.member_id===m.id&&LIVE.includes(l.status));
   return'<div class="card"><div class="tx" style="padding-top:0">'+av(m.full_name)+'<div class="bd"><b>'+esc(m.full_name)+'</b><span class="mu sm">'+esc(m.mobile||'–')+' · '+esc(m.upi_id)+'</span></div><span class="chip '+(m.status==='active'?'ok':'bad')+'">'+esc(m.status.toUpperCase())+'</span></div><div class="box">'+kv('Current limit',fm(m.current_limit))+kv('Live loan',ll?NM[ll.status]+' · '+fm(ll.principal):'None')+kv('Record',onTime(m.id))+'</div><div class="row nw"><input id="lm'+m.id+'" type="number" inputmode="decimal" placeholder="New limit ₹"><button class="soft" data-a="set_limit" data-id="'+m.id+'">Edit Limit</button></div><div class="row">'+(m.status==='active'?'<button class="ghost cp" data-a="set_status" data-v="suspended" data-id="'+m.id+'">Suspend</button>':'<button class="ok cp" data-a="set_status" data-v="active" data-id="'+m.id+'">'+(m.status==='pending'?'Approve member':'Reinstate')+'</button>')+'<button class="bad cp" data-a="set_status" data-v="blocked" data-id="'+m.id+'">Block</button><button class="soft cp" data-pdf="statement" data-id="'+m.id+'">'+ic('file',16)+'Statement PDF</button></div></div>'}).join('')||'<div class="card">'+empty('No members yet. Generate an invite code to add one.')+'</div>')}
function ownerReports(){const fs=D.fs||{},op=D.loans.filter(l=>OPEN.includes(l.status)),cl=D.loans.filter(l=>l.status==='closed'),tot=(fs.pool||0)+(fs.outstanding||0),
  od=op.filter(l=>l.status!=='active').reduce((s,l)=>s+outP(l),0),rN=cl.length?R(cl.filter(l=>l.closed_on_time).length*100/cl.length):null,uN=tot>0?R((fs.outstanding||0)*100/tot):null;
 const kp=(i,c,v,t)=>'<div class="kpi">'+ibb(i,c+' sm')+'<b>'+v+'</b><span>'+t+'</span></div>';
 return sec('Performance')+'<div class="kpis">'+kp('check','ok',rN===null?'–':rN+'%','On-time repayment rate')+kp('pct','in',uN===null?'–':uN+'%','Pool utilization')+kp('wallet','in',fm(fs.outstanding||0),'Principal outstanding')+kp('alert',od?'bad':'gr',fm(od),'Overdue / defaulted')+kp('trend','ok',fm((fs.fees||0)+(fs.late_fees||0)),'Net fee revenue')+kp('users','gr',fm(fs.ceiling||0),'Ceiling per member')+'</div>'+
  '<div class="card" style="margin-top:14px"><div class="row sb" style="margin-top:0"><span class="mu sm">On-time rate</span><b>'+(rN===null?'–':rN+'%')+'</b></div><div class="bar g"><i style="width:'+(rN||0)+'%"></i></div><div class="row sb"><span class="mu sm">Pool utilization</span><b>'+(uN===null?'–':uN+'%')+'</b></div><div class="bar"><i style="width:'+(uN||0)+'%"></i></div><p class="mu sm" style="margin:8px 0 0">Processing fees '+fm(fs.fees||0)+' · late fees '+fm(fs.late_fees||0)+'</p></div>'+
  sec('Member performance')+'<div class="card"><div class="sc"><table><tr><th>Member</th><th>On-time</th><th>Limit</th><th>Overdue</th></tr>'+D.pr.filter(m=>m.role==='member').map(m=>{const c=D.loans.filter(l=>l.member_id===m.id&&l.status==='closed'),ot=c.filter(l=>l.closed_on_time).length,o2=op.filter(l=>l.member_id===m.id&&l.status!=='active').reduce((s,l)=>s+outP(l),0);return'<tr><td>'+esc(m.full_name)+'</td><td>'+(c.length?ot+'/'+c.length:'–')+'</td><td>'+fm(m.current_limit)+'</td><td>'+fm(o2)+'</td></tr>'}).join('')+'</table></div></div>'+
  sec('Risk')+'<div class="card">'+(op.filter(l=>l.status!=='active').map(l=>'<div class="tx">'+ibb('alert','bad sm')+'<div class="bd"><b>'+esc(U(l.member_id).full_name)+'</b><span class="mu sm">'+fm(outP(l))+' outstanding · '+(-dd(l.due_date))+' days late · late fees '+fm(lfDue(l))+'</span></div></div>').join('')||empty('No overdue loans'))+'<p class="mu sm" style="margin:8px 0 0">Expected collections: '+fm(fs.outstanding||0)+'</p></div>'+
  sec('Export')+'<div class="card"><div class="row nw"><button class="soft" style="flex:1" data-a="exportcsv">'+ic('file',18)+'Full CSV Backup</button><button class="soft" style="flex:1" data-a="ledgerpdf">'+ic('file',18)+'Ledger PDF</button></div><p class="mu sm" style="margin:8px 0 0">Keep backups somewhere safe and private.</p></div>'}
function ownerSettings(){
 return sec('Rules')+settingsView()+sec('Security')+securityCard()+sec('Maintenance &amp; audit')+'<div class="card"><button class="soft blk" data-a="daily_job">'+ic('bolt',18)+'Run Midnight Daily Job Now</button><p class="mu sm cn" style="margin:10px 0 0">It runs automatically at midnight IST. Safe to run again.</p></div><div class="card"><h3>Audit log</h3>'+(D.au.map(a=>'<div class="tx">'+ibb('shield','gr sm')+'<div class="bd"><b>'+esc(a.action)+'</b><span class="mu sm">'+esc(a.target_table)+' '+esc(a.target_id)+' · '+new Date(a.created_at).toLocaleString()+'</span></div></div>').join('')||empty('Empty'))+'</div>'}

// ---- shell: header, toast, drawer, nav
const seenKey=()=>'emerger-nt:'+(me&&me.id),seen=()=>{try{return +localStorage.getItem(seenKey())||0}catch(e){return 0}};
const unread=()=>D&&me?D.nt.filter(n=>n.id>seen()).length:0;
function seenAll(){try{if(D&&D.nt.length)localStorage.setItem(seenKey(),Math.max(...D.nt.map(n=>n.id)))}catch(e){}}
let wasSeen=0;
function drawerHtml(){if(!drawer||!D)return'';
 return'<div class="dr"><div class="hd"><h2>Notifications</h2><span class="mu sm">'+D.nt.length+' recent</span></div>'+(D.nt.map(n=>'<div class="it'+(n.id>wasSeen?' nw':'')+'">'+ibb('bell','in sm')+'<div><b>'+esc(n.title)+'</b><span>'+esc(n.body)+'</span><div class="mu sm">'+new Date(n.created_at).toLocaleString()+'</div></div></div>').join('')||'<div class="it mu">Nothing yet</div>')+'</div>'}
function banner(){const z=$('banner-zone');z.innerHTML=busy?'<div class="bn l">Loading…</div>':msg?'<div class="bn '+(mk==='s'?'s':mk==='i'?'i':'e')+'" role="alert">'+ic(mk==='s'?'check':mk==='i'?'shield':'alert',20)+'<span>'+esc(msg)+'</span></div>':'';
 clearTimeout(clr);if(msg&&!busy){const m0=msg;clr=setTimeout(()=>{if(msg===m0){msg='';banner()}},mk==='e'?12000:7000)}}
function navHtml(){if(!me||locked||!D||!me.mobile)return'';const T=me.role==='owner'?OT:MT,n=inboxN();
 return'<div class="in">'+T.map(([k,t,i])=>'<button data-t="'+k+'" class="'+(k===tab?'on':'')+'"'+(k===tab?' aria-current="page"':'')+'>'+ic(i,22)+t+(k==='inbox'&&n?'<span class="cnt">'+n+'</span>':'')+'</button>').join('')+'</div>'}
let lastModals='';
function renderModals(){const h=modalsHtml();if(h!==lastModals){lastModals=h;$('modals').innerHTML=h}}
function snapshot(){const s={},a=document.activeElement;document.querySelectorAll('#app input[id]').forEach(i=>{s[i.id]=i.value});return{s,f:a&&a.id&&$('app').contains(a)?a.id:null}}
let fresh=false;
function restore(x){if(!fresh)for(const k in x.s){const i=$(k);if(i&&i.value!==x.s[k])i.value=x.s[k]}fresh=false;if(x.f&&$(x.f))try{$(x.f).focus()}catch(e){}}
function draw(){
 if(!sb)return;const sp=$('agr')?$('agr').scrollTop:0,snap=snapshot();
 const ready=!!(me&&me.mobile&&!locked),authScreen=!me||!me.mobile;
 $('top').style.display=ready?'':'none';document.body.classList.toggle('auth',authScreen);
 if(ready){$('avw').innerHTML=av(me.full_name);$('hn').innerHTML=esc(me.full_name.split(' ')[0])+'<span class="rb">'+me.role.toUpperCase()+'</span>';
  $('bell').innerHTML=ic('bell',20)+'<span id="bellc" class="cnt" style="display:none"></span>';$('pinb').innerHTML=ic('lock',19)}
 $('bell').style.display=ready&&D?'':'none';$('pinb').style.display=ready?'':'none';
 if(!drawer)wasSeen=seen();const u=ready&&D?(drawer?0:unread()):0;if($('bellc')){$('bellc').style.display=u?'':'none';$('bellc').textContent=u>9?'9+':u}
 let v;
 if(!me)v=hasUser?joinView():loginView();
 else if(!me.mobile)v=mobView();
 else v=locked?'':!D?'<p class="mu">Loading…</p>':me.role==='owner'?ownerView():memberView();
 banner();$('drawer').innerHTML=locked?'':drawerHtml();
 $('app').innerHTML=v;restore(snap);
 const nv=navHtml();$('nav').innerHTML=nv;document.body.classList.toggle('nonav',!nv);
 renderModals();
 if($('agr')){$('agr').scrollTop=sp;agrCheck()}}
boot();

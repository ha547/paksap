const $=id=>document.getElementById(id);
$('enter').onsubmit=async event=>{
  event.preventDefault();if($('submit').disabled)return;
  $('message').textContent='';$('submit').disabled=true;
  try{
    const code=$('code').value;
    $('code').value='';
    const r=await fetch(location.pathname,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Workspace':'1'},body:JSON.stringify({op:'unlock',code}),signal:AbortSignal.timeout(18000)});
    if(!r.ok)throw Error(r.status===429?'Too many attempts. Try again in ten minutes.':'Access denied. Check your access code.');
    $('enter').reset();location.reload();
  }catch(err){$('message').textContent=err.message||'Sign in failed. Try again.';$('submit').disabled=false;}
};
window.addEventListener('pagehide',()=>$('enter').reset());
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});

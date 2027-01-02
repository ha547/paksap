const $=id=>document.getElementById(id);
if(boot.trusted){
  $('key').required=false;$('fileRow').hidden=true;
  $('help').textContent='This browser is trusted. Enter your access code.';
}
$('enter').onsubmit=async event=>{
  event.preventDefault();if($('submit').disabled)return;
  $('message').textContent='';$('submit').disabled=true;
  try{
    const file=$('key').files[0];
    if(!boot.trusted&&(!file||file.size>200||!file.size))throw Error('Select the original private key file.');
    const code=$('code').value,key=file?(await file.text()).trim():'';
    $('code').value='';
    const r=await fetch(location.pathname,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Workspace':'1'},body:JSON.stringify({op:'unlock',code,key,remember:$('remember').checked}),signal:AbortSignal.timeout(18000)});
    if(!r.ok)throw Error(r.status===429?'Too many attempts. Try again in ten minutes.':'Access denied. Check your code and key file.');
    $('enter').reset();location.reload();
  }catch(err){$('message').textContent=err.message||'Sign in failed. Try again.';$('submit').disabled=false;}
};
window.addEventListener('pagehide',()=>$('enter').reset());
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});

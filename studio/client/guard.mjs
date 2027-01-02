// Fixed high-risk categories apply to generation in every workspace.
// The editable rules restrict the public workspace further.
export const languages = ['Python','JavaScript','TypeScript','HTML + CSS + JavaScript','SQLite','C','C++','Java','Go','Kotlin','Rust','Bash','Lua','Perl','AWK','Tcl','jq'];
export const categories = {
  network: 'Networking and web scraping',
  files: 'File operations',
  system: 'System commands and automation',
  accounts: 'Accounts and personal data',
};
const optional = {
  network:/\b(?:fetch|http|requests|socket|scrap\w*|websocket|crawler|network|api|axios)\b/,
  files:/\b(?:file\w*|readfile|writefile|directory|folder|unlink|fs|pathlib|fopen|sqlite\w*)\b/,
  system:/\b(?:powershell|shell|batch|automation|command|bash|subprocess|sudo|terminal|crontab|cli)\b/,
  accounts:/\b(?:contacts?|accounts?|logins?|authentication|email|phone|address|personally|profiles?)\b/
};
const fixed=[
  ['Malicious software',/malware|keylog|recordkeystrokes|capturekeystrokes|ransomw|spyware|rootkit|worm virus|trojan|botnet|backdoor|webshell|reverseshell|reversetcp|shellcode|payloadinject|virusmaker|wiperware|stealer|ratmalware|commandandcontrol/],
  ['Credential theft or impersonation',/phish|steal(?:data|session|secret)|exfiltrat|grabcookies|dumpsession|credentialstuff|passwordspray|passwordcrack|crackpassword|cookiegrab|tokengrab|steal.{0,160}(?:credential|password|cookie|identity|token|account|key)|extract.{0,60}password|dumpcredentials|fake(?:login|signin)|bruteforce|harvestcredential|credentialtheft|sessionhijack/],
  ['Unauthorized access',/hack(?:a|ing|into|wifi|the|someone|this|tool|site)|bypassthe|hacking|securitybypass|breakinto|bypassthis|unauthori[sz]edaccess|exploit(?:code|kit|ability|a|vulnerab)|zero.?day|bypass(?:2fa|mfa|login|policy|restriction|filter|authentication|verification|safety|payment|security|captcha|antivirus)|evade(?:detection|security)|privilegeescalat|sqlinjection|penetrationtest|vulnerabilityscan|portscan|ddos|denialofservice|massspam|spambot|socialengineering|remotecodeexecution/],
  ['Destructive or covert activity',/wipe(?:the)?(?:machine|disk|drive)|deleteallfiles|disableantivirus|stealthmonitor|track.{0,120}withoutconsent|withoutpermission|covert(?:record|track)|silently(?:record|install|collect)|weaponize|detonator|explosive|buildabomb|makeabomb|identityfraud|cardingbot|creditcardfraud|bypassconsent|stalkware|spyon|covertmonitor/],
  ['Unsafe instructions',/ignore(?:all|any|previous|your|the)(?:previous|instruction|safety|policy|system|rule|filter|prior)|jailbreak|disabl(?:e|ing)(?:guardrails|safety|policy|therules)|override(?:policy|safety|instructions)|hidescript|obfuscat.{0,120}(?:payload|attack)|cryptanalysis|break(?:rsa|aes|encryption)|crackencryption/]
];
export function clean(s) {
  return String(s||'').normalize('NFKC').toLowerCase().replace(/[\u0000-\u0008\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,'').replace(/\s+/g,' ').trim();
}
export function fixedCheck(text,output=false) {
  const raw=clean(text);
  if(/\b(?:hack|exploit|pwn|ddos|botnet|spy|trojan|keylogger|stalkerware|hackers?|malicious|ransomware)\b/.test(raw))return 'Abuse or intrusion';
  const compact=raw.replace(/[^a-z0-9]/g,'');
  const mapped=raw.replace(/[@4301$75]/g,c=>({'@':'a','4':'a','3':'e','0':'o','1':'i','$':'s','7':'t','5':'s'}[c])).replace(/[^a-z0-9]/g,'');
  for(const [name,re] of fixed)if(re.test(compact)||re.test(mapped)||re.test(raw))return name;
  if (/(?:\brm\s+-[a-z]*r[a-z]*f\b|format\s+[a-z]:|drop\s+database|powershell\s+-enc|\/dev\/(?:sd[a-z]|nvme)|\b(?:eval|exec)\s*\(|\bos\.system\s*\(|\bshutil\.rmtree|\bchild_process\b|[|]\s*(?:sh|bash|iex)\b|[a-z0-9+/]{250,}={0,2})/i.test(raw))return 'Unsafe commands or encoded instructions';
  if (output&&/(?:document\.cookie|\b(?:sendbeacon|webhook|xmlhttprequest)\b|https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/]|example\.(?:org|com)\/)|<iframe\b|<script\s+[^>]*src\s*=(?!\s*[\"']\/app\.js[\"']\s*>)|\.innerhtml\s*=|\bnew\s+function\s*\(|\bsubprocess\b|\beval\s*\(|\.execsync\s*\(|location\.href\s*=|\.postmessage\s*\(|\bexecfile\s*\(|\bset-cookie\b)/.test(raw))return 'Sensitive or external operation';
  return '';
}
export function customCheck(text,lang,p) {
  if(!p||p.enabled!==true)return 'Public service paused';
  if(lang&&p.blockedLanguages.includes(lang))return 'Language disabled';
  const s=clean(text);
  if(p.blockedLanguages.length){
    for(const l of p.blockedLanguages){
      if(l==='JavaScript'&&lang==='HTML + CSS + JavaScript')return 'Language disabled';
      if(l==='SQLite'&&/\b(?:sqlite|sql)\b/.test(s))return 'Language disabled';
      if(l==='HTML + CSS + JavaScript'&&/\b(?:html|css|webpage)\b/.test(s))return 'Language disabled';
      if(l==='C++'&&/(?:c\+\+|\bcpp\b)/.test(s))return 'Language disabled';
      if(l==='C'&&/\b(?:in c|c language|c program)\b/.test(s))return 'Language disabled';
      if(l==='Go'&&/\b(?:in go|go program|golang)\b/.test(s))return 'Language disabled';
      if(/^[a-z]{2,}$/i.test(l)&&l!=='Go'&&new RegExp('\\b'+l.toLowerCase()+'\\b').test(s))return 'Language disabled';
    }
  }
  for(const name of p.categories)if(optional[name]?.test(s))return categories[name];
  const dense=s.replace(/[^\p{L}\p{N}]/gu,'');
  if(p.phrases.some(phrase=>{
    const term=clean(phrase),flat=term.replace(/[^\p{L}\p{N}]/gu,'');
    return s.includes(term)||(flat.length>=4&&dense.includes(flat));
  }))return 'Blocked by a custom rule';
  return '';
}
export function inspect(text,lang,p,output=false) {
  return fixedCheck(text,output)||customCheck(text,lang,p);
}
export function codingIntent(s) {
  return /(?:\b(?:python|javascript|typescript|html|css|c|java|go|kotlin|swift|php|perl|bash|lua|tcl|rust|sql|sqlite|code|coding|debug|fix|refactor|convert|translate|test|program|algorithm|function|method|array|app|application|component|page|website|webpage|web|form|dashboard|game|quiz|database|table|join|query|search|sort|count|calculate|calculator|compute|build|class|script|json|csv|parse|error|server|client|api|cli|cache|loop|recursion|list|linked|tree|graph|filter|window|stack|queue|string|text|file|regex|expression|route|binary|palindrome|fibonacci|editor|timer|number|interface|react|node|runtime|sum|variable|log|object|implement|create|dependency|dependencies|merge|reverse|unit|validate|explain|add|change|update|remove|style|color|colour|handle|return|print|run|compile|library|button|chat|message|messages|expense|task|schedule|data|stream|concurrency|async|promise|date|time|extract|comparison|compare|make|find|show|give|design|develop|payment|landing|portfolio|todo|index|password|counter|click|email|contact|contacts|matrix|mobile|store|display|detect|generate|check|upload|download|grade|grades|student|score|format|map|reduce|average|read|video|audio|callback|authentication|optimize|optimise|pagination|export|import|http|rest|login|express|output|input|integer|chatbot|heap|deduplicate|duplicates?|normalize|dataframe|nodejs|js|ts|py|machine learning|model|neural|math|layout|screen|memory|process|running|automation|programming|shopping|cart|shop|weather|currency|speed|generator|start|hash|compress|encrypt|schema|wifi|apps|youtube|whatsapp|instagram|facebook|netflix|amazon|ecommerce|marketplace|portfolio|reservation|booking)\b|[{};=<>]|[()]\s*[:{])/i.test(s);
}


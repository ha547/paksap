import React, {useState} from 'react';

const SUPPORT_EMAIL = 'infopaksap@gmail.com';
const SUPPORT_SUBJECT = 'PAKSAP Support';
const to = encodeURIComponent(SUPPORT_EMAIL);
const subject = encodeURIComponent(SUPPORT_SUBJECT);
const PROVIDERS = [
  { label: 'Open with Gmail', href: `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${subject}` },
  { label: 'Open with Yahoo Mail', href: `https://compose.mail.yahoo.com/?to=${to}&subject=${subject}` },
  { label: 'Open with Outlook', href: `https://outlook.live.com/mail/0/deeplink/compose?to=${to}&subject=${subject}` },
  { label: 'Open with Outlook (work or school)', href: `https://outlook.office.com/mail/deeplink/compose?to=${to}&subject=${subject}` },
];

export function HelpSupport() {
  const [status,setStatus]=useState('');
  const copyEmail=async()=>{
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL);
      setStatus('Email copied.');
    } catch {
      setStatus('Select the email address to copy it manually.');
    }
  };
  return (
    <section aria-label="Help & Support" className="rounded-xl border border-[#2A3942] bg-[#111B21] p-4 sm:p-6 space-y-3">
      <h2 className="text-base font-semibold text-[#E9EDEF]">Help &amp; Support</h2>
      <div className="flex flex-wrap items-center gap-3">
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${subject}`} className="text-sm font-medium text-[#00A884] underline break-all select-text">{SUPPORT_EMAIL}</a>
        <button type="button" onClick={()=>void copyEmail()} className="min-h-11 px-3 py-2 rounded-lg border border-[#34505b] text-sm font-semibold">Copy email</button>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Choose your email provider">
        {PROVIDERS.map(({label,href})=><a key={label} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center min-h-11 px-3 py-2 rounded-lg border border-[#34505b] text-sm font-semibold text-[#E9EDEF] hover:bg-[#202C33] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ps-accent)]">{label}</a>)}
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${subject}`} className="inline-flex items-center min-h-11 px-3 py-2 rounded-lg border border-[#34505b] text-sm font-semibold text-[#E9EDEF] hover:bg-[#202C33]">Open with default email app</a>
      </div>
      <p className="text-sm text-[#AEBAC1]">Use any email provider to send a message to our support inbox.</p>
      {status&&<p role="status" className="text-sm text-[#AEBAC1]">{status}</p>}
    </section>
  );
}

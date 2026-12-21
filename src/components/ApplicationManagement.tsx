import React, {useState} from 'react';
import {Trash2} from './PaksapIcons';
import {currentInstalledApp, requestCurrentDeviceUninstall} from '../services/installedApp';

export function ApplicationManagement() {
  const kind = currentInstalledApp();
  const [notice, setNotice] = useState('');
  if (!kind) return null;
  return <section aria-label="Application Management" className="rounded-xl border border-[#2A3942] bg-[#111B21] p-4 sm:p-6 space-y-3">
    <h2 className="text-base font-semibold">Application Management</h2>
    <button type="button" onClick={() => setNotice(requestCurrentDeviceUninstall(kind))}
      className="inline-flex min-h-11 items-center gap-2 px-4 py-2 rounded-lg border border-red-500/50 text-red-400 font-semibold text-sm hover:bg-red-500/10">
      <Trash2 size={18} aria-hidden="true"/> Uninstall from this device
    </button>
    {notice && <p role="status" className="text-sm text-[#AEBAC1]">{notice} Uninstalling may remove data stored only on this device. Your account and other devices are unaffected.</p>}
  </section>;
}

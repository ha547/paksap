import {OFFICIAL_ORIGIN,LEGACY_ORIGIN} from '../services/publicOrigin';
import {updateSafe} from '../services/appUpdates';

/** Never redirect existing installations: browser storage is scoped by origin.
 * Recovery is user-initiated and uses PAKSAP's existing encrypted backup flow. */
export function DomainRecovery(){
  const legacy=location.origin===LEGACY_ORIGIN;
  if(!legacy&&location.origin!==OFFICIAL_ORIGIN)return null;
  const native=window as Window & {PaksapNavigation?:{switchDomain?:(legacy:boolean)=>void;canRecoverPreviousData?:()=>boolean};PaksapDomainNavigation?:{switchDomain:(legacy:boolean)=>void}};
  if(!legacy&&native.PaksapNavigation?.canRecoverPreviousData&&!native.PaksapNavigation.canRecoverPreviousData())return null;
  const go=()=>{
    if(!updateSafe(true)){window.alert('Finish any active call, transfer or unsaved form before switching addresses.');return;}
    const target=legacy?OFFICIAL_ORIGIN:LEGACY_ORIGIN;
    if(!window.confirm(legacy
      ?'Have you saved your encrypted backup? Restore it at paksap.com to keep your existing data. The old local data will not be deleted.'
      :'Open the previous address to back up your old local messages? This will not erase any data.'))return;
    if(native.PaksapNavigation?.switchDomain){native.PaksapNavigation.switchDomain(!legacy);return;}
    if(native.PaksapDomainNavigation?.switchDomain){native.PaksapDomainNavigation.switchDomain(!legacy);return;}
    if(/PAKSAP(?:Desktop|Native|Android)\//.test(navigator.userAgent)){
      window.alert('Save an encrypted backup here and restore it at paksap.com in your browser. Keep this installed app and its data; do not uninstall it.');
      return;
    }
    location.assign(target+'/');
  };
  return <div className="rounded-lg border border-[var(--ps-line)] p-3 text-sm text-[var(--ps-text)] space-y-2">
    <p>{legacy?'PAKSAP has moved to paksap.com. Back up your encrypted data here before switching.':'Used PAKSAP before the address changed? Your previous encrypted data may still be available on this device.'}</p>
    <button type="button" className="ps-social-secondary" onClick={go}>{legacy?'Continue to paksap.com':'Recover previous local data'}</button>
  </div>;
}

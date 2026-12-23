import {Focus, Maximize2, Minimize2} from './PaksapIcons';
import type {Framing} from '../hooks/useCameraFit';

const labels = {auto: 'Auto fit', contain: 'Full frame', cover: 'Fill screen'};

export function CameraFraming({value, onChange, compact = false}: {
  value: Framing;
  onChange: (value: Framing) => void;
  compact?: boolean;
}) {
  const Icon = value === 'auto' ? Focus : value === 'cover' ? Maximize2 : Minimize2;
  return <label className="ps-video-fit" title={`Video framing · ${labels[value]}`}>
    <Icon size={compact ? 20 : 18} aria-hidden="true"/>
    {!compact && <span aria-hidden="true">{labels[value]}</span>}
    <select aria-label="Video framing" value={value} onChange={event => onChange(event.target.value as Framing)}>
      {Object.entries(labels).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
    </select>
  </label>;
}

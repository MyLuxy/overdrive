import {isDlc, requiredFirmware} from './sources.js';
import {sourceKind} from '../state/download-sources.js';
import {isPatchOnly} from '../state/release-sets.js';

// Source-specific download notes. Package format alone carries no firmware cap.
export function notesFor(release) {
  const notes = [];
  if (isDlc(release)) notes.push({tone: 'warn', icon: 'package', key: 'dlc'});
  if (isPatchOnly(release)) notes.push({tone: 'warn', icon: 'fileMinus', key: 'patch'});
  let kind = 'direct';
  try { kind = sourceKind(release.parts?.[0]?.sources[0] ?? release); } catch {}
  if (kind === 'vikingfile') notes.push({tone: 'info', icon: 'globe', key: 'browserViking'});
  else if (['browser', 'akirabox', 'datanodes', 'buzzheavier'].includes(kind))
    notes.push({tone: 'info', icon: 'globe', key: 'browserOther'});
  const need = requiredFirmware(release);
  if (need !== null && !isDlc(release))
    notes.push({tone: 'info', icon: 'cpu', key: 'firmware', values: {need: `${need}.xx`}});
  return notes;
}

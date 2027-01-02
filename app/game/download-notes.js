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
  // The link of these hosts is captured once the player presses their page's own button.
  if (['vikingfile', 'akirabox', 'datanodes', 'buzzheavier'].includes(kind))
    notes.push({tone: 'info', icon: 'globe', key: 'browserPage'});
  else if (kind === 'browser') notes.push({tone: 'info', icon: 'globe', key: 'browserOther'});
  const need = requiredFirmware(release);
  if (need !== null && !isDlc(release))
    notes.push({tone: 'info', icon: 'cpu', key: 'firmware', values: {need: `${need}.xx`}});
  return notes;
}

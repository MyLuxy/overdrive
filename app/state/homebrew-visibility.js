// Catalogue visibility only. Remove an ID here to show that app again.
// Match stable IDs so renaming an app does not undo the preference.
const HIDDEN_HOMEBREW_IDS = new Set([
  'PPSA11453', // BlackBox
  'PPSA98520', // FuckDLPSTeam
  'PPSA99000', // ProsperoStore
]);

function hiddenHomebrew(app) {
  return HIDDEN_HOMEBREW_IDS.has(app?.titleid)
    || HIDDEN_HOMEBREW_IDS.has(app?.titleId)
    || HIDDEN_HOMEBREW_IDS.has(app?.homebrew?.apiId)
    || HIDDEN_HOMEBREW_IDS.has(typeof app?.id === 'string' ? app.id.replace(/^hb-/, '') : app?.id);
}

export { hiddenHomebrew };

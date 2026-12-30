// Catalogue visibility only. Every app the catalogue files under "store" is hidden, new ones included;
// the IDs stay hidden whatever their category becomes.
// Match stable IDs so renaming an app does not undo the preference.
const HIDDEN_HOMEBREW_IDS = new Set([
  'PPSA11453', // BlackBox
  'PPSA98520', // FuckDLPSTeam
  'PPSA99000', // ProsperoStore
  'PPSA99059', // Padrino Store
]);

function hiddenHomebrew(app) {
  return app?.category === 'store'
    || HIDDEN_HOMEBREW_IDS.has(app?.titleid)
    || HIDDEN_HOMEBREW_IDS.has(app?.titleId)
    || HIDDEN_HOMEBREW_IDS.has(app?.homebrew?.apiId)
    || HIDDEN_HOMEBREW_IDS.has(typeof app?.id === 'string' ? app.id.replace(/^hb-/, '') : app?.id);
}

export { hiddenHomebrew };

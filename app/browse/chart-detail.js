/** A chart row's grey detail line, with the installed label after it when the game is on the console. */
export function installedDetail(detail, installed, label) {
  return installed ? `${detail} \xB7 ${label}` : detail;
}

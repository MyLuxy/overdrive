const APPMETA = "/user/appmeta";
const TITLE_ID = /^[A-Z]{4}\d{5}$/;
const RELEASE_TITLE_ID = /^(?:PPSA|CUSA)\d{5}/;
const VERSION = /^\d+(?:\.\d+)*$/;
const TITLES_FOR_MS = 5000;
const NOT_INSTALLED = { state: "none" };

const NO_APPS = {
  exists: () => false,
  readFile: () => {
    throw new Error("No installed apps off the PS5");
  },
  readDir: () => []
};

let titlesCache = null;

/** The console's file system on the PS5; elsewhere one with nothing installed, so previews never report a game as installed. */
export function installedAppsOn(platform, fs) {
  return platform === "ps5" ? fs : NO_APPS;
}

/** A release can target another region's title ID, which its filename starts with; otherwise it is the game's own. */
export function releaseTitleId(game, release) {
  const prefix = RELEASE_TITLE_ID.exec(release?.filename ?? "");
  return prefix ? prefix[0] : game.titleId || game.id;
}

/** The dot-separated parts as written, without a leading "v", or null when the text is not a version. */
function versionText(version) {
  const text = String(version ?? "").trim().replace(/^v/i, "");
  return VERSION.test(text) ? text.split(".") : null;
}

/** Whether the text reads as a version such as "v01.200" or "01.200.000". */
export function knownVersion(version) {
  return versionText(version) !== null;
}

/**
 * Orders two versions by their numeric parts, or returns null when they cannot be ordered. Release labels
 * write the minor part in two or three digits ("v1.12" beside "01.100.000"), and those read differently as
 * decimals and as integers, so a minor part of another width under the same major is left unordered.
 */
export function compareVersions(a, b) {
  const leftText = versionText(a);
  const rightText = versionText(b);
  if (!leftText || !rightText) return null;
  const left = leftText.map(Number);
  const right = rightText.map(Number);
  if (left[0] === right[0] && leftText.length > 1 && rightText.length > 1 && leftText[1].length !== rightText[1].length) return null;
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

/** A short label such as "v01.200" with trailing zero parts dropped, or "" when the text is not a version. */
export function versionLabel(version) {
  if (!knownVersion(version)) return "";
  const parts = String(version ?? "").trim().replace(/^v/i, "").split(".").filter(Boolean);
  while (parts.length > 2 && Number(parts.at(-1)) === 0) parts.pop();
  return parts.length ? `v${parts.join(".")}` : "";
}

/** The installed copy's content version from its param.json, "" when it names none, or null when it is not installed. */
export function installedVersion(fs, titleId) {
  const path = `${APPMETA}/${titleId}/param.json`;
  try {
    if (!fs.exists(path)) return null;
    const param = JSON.parse(fs.readFile(path));
    return { version: typeof param?.contentVersion === "string" ? param.contentVersion : "" };
  } catch {
    return null;
  }
}

/** The title IDs installed on internal and extended storage alike, read again after a few seconds. */
export function installedTitles(fs, now = Date.now()) {
  if (titlesCache?.fs === fs && now - titlesCache.at < TITLES_FOR_MS) return titlesCache.titles;
  let titles;
  try {
    titles = new Set(fs.readDir(APPMETA).map((entry) => entry.name).filter((name) => TITLE_ID.test(name)));
  } catch {
    titles = new Set();
  }
  titlesCache = { fs, at: now, titles };
  return titles;
}

/** Makes the next installedTitles call read the console again, as after an install. */
export function invalidateInstalledTitles() {
  titlesCache = null;
}

/** Calls onInstall when the queue reports a job installed that it had not before, after making the titles read again. */
export function watchInstalls(queue, onInstall) {
  let seen = null;
  return queue.subscribe((jobs) => {
    const installed = jobs.filter((job) => job.state === "installed").map((job) => job.id);
    const fresh = seen !== null && installed.some((id) => !seen.has(id));
    seen = new Set(installed);
    if (!fresh) return;
    invalidateInstalledTitles();
    onInstall();
  });
}

/** A homebrew release carries its app's own version, not the console's content version, so it is never compared. */
export function installCheck(fs, game, release) {
  if (game.homebrew) return NOT_INSTALLED;
  const installed = installedVersion(fs, releaseTitleId(game, release));
  if (!installed) return NOT_INSTALLED;
  const order = compareVersions(release?.version, installed.version);
  if (order === null) return { state: "unknown", installed };
  return { state: order > 0 ? "newer" : "same", installed };
}

/** Whether a catalog game is among the installed titles; homebrew never counts, as in installCheck. */
export function gameInstalled(titles, game) {
  return !game.homebrew && titles.has(game.titleId || game.id);
}

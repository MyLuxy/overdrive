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

export function installedAppsOn(platform, fs) {
  return platform === "ps5" ? fs : NO_APPS;
}

export function releaseTitleId(game, release) {
  const prefix = RELEASE_TITLE_ID.exec(release?.filename ?? "");
  return prefix ? prefix[0] : game.titleId || game.id;
}

function versionParts(version) {
  const text = String(version ?? "").trim().replace(/^v/i, "");
  if (!VERSION.test(text)) return null;
  return text.split(".").map(Number);
}

export function knownVersion(version) {
  return versionParts(version) !== null;
}

export function compareVersions(a, b) {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left || !right) return null;
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function versionLabel(version) {
  const parts = String(version ?? "").trim().replace(/^v/i, "").split(".").filter(Boolean);
  while (parts.length > 2 && Number(parts.at(-1)) === 0) parts.pop();
  return parts.length ? `v${parts.join(".")}` : "";
}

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

export function invalidateInstalledTitles() {
  titlesCache = null;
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

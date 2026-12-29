// The new Settings page's content, kept apart from its layout: three groups of tiles, each tile's
// current value, the choices its own page lists and the panel that says what the focused choice
// does. Keys are i18n keys and everything else is plain data, so SettingsScreen.jsx stays markup.
//
// The groups are the PS5's order: General first, then what Downloads does, then the services a link
// or a magnet can be handed to. "Disk for downloads" shows only when there is more than one drive,
// as before (issue #103).

import { formatPercent2 } from '../i18n/core.js';
import { LOCALES, isRTL } from '../i18n/locales.js';
import { driveName } from '../state/drive-names.js';
import { LIMITS } from '../state/speed-limit.js';
import { CONNECTIONS } from '../state/connection-limit.js';
import { DEBRID, DEBRID_NAMES } from '../state/debrid-hosts.js';
import { MODES } from '../state/pkg-mode.js';
import { MODES as BROWSERS } from '../state/browser-mode.js';
import { formatBytes } from '../state/size.js';
import { AwakeHourChoices } from '../state/download-schedule.constants.js';
import { LEVELS } from './haptics.js';

  var GROUPS = [
    { key: "general", title: "settings.group.general", items: ["vibration", "language"] },
    { key: "downloads", title: "settings.group.downloads", items: ["speed", "disk", "pkg", "cleanup", "browser", "awake", "poweroff"] },
    { key: "services", title: "settings.group.services", items: ["torbox", "qbittorrent", "archive", "viking"] }
  ];

  // `brand` draws the service's own logo, the same mark the Downloads page puts on its cards.
  var ITEMS = {
    vibration: { icon: "controller", title: "settings.vibration", lead: "settings.vibrationDetail" },
    language: { icon: "languages", title: "language.title", lead: "language.subtitle" },
    speed: { icon: "gauge", title: "settings.speedPage", lead: "settings.speedLimitDetail" },
    disk: { icon: "hardDrive", title: "settings.disk", lead: "settings.diskDetail" },
    pkg: { icon: "package", title: "settings.pkgMode", lead: "settings.pkgModeDetail" },
    cleanup: { icon: "trash", title: "settings.deletePackages", lead: "settings.deletePackagesDetail" },
    browser: { icon: "globe", title: "settings.browser", lead: "settings.browserDetail" },
    awake: { icon: "clock", title: "settings.awake", lead: "settings.awakeDetail" },
    poweroff: { icon: "power", title: "settings.powerOff", lead: "settings.powerOffDetail" },
    torbox: { brand: "torbox", title: "add.torboxName", lead: "settings.torboxLead" },
    qbittorrent: { brand: "qbittorrent", title: "add.qbittorrentName", lead: "settings.qbittorrentLead" },
    archive: { brand: "archive", title: "settings.archive", lead: "settings.archiveDetail" },
    viking: { brand: "viking", title: "add.viking", lead: "add.vikingBody" }
  };

  // The services a page opens, and the one whose account is linked from the phone with a QR code
  // (device-login.js); the typed key stays beside it, as on the Downloads page.
  var SERVICES = ["torbox", "qbittorrent"];
  var PHONE = ["torbox"];
  var MODE_DETAIL = { ask: "settings.pkgAskDetail", console: "settings.pkgConsoleDetail", overdrive: "settings.pkgOverdriveDetail" };

  function mask(key) {
    return `••••${key.slice(-4)}`;
  }

  function localeName(code) {
    const found = LOCALES.find((locale) => locale.code === code);
    return found ? found.name : code;
  }

  // "50%" or "Off", the one wording the vibration step has everywhere it shows.
  function levelText(t2, level) {
    return level ? formatPercent2(level) : t2("settings.vibrationOff");
  }

  function debridLabel(mode, t2) {
    return mode === "ask" ? t2("settings.pkgMode.ask") : mode === "off" ? t2("debrid.none.title") : DEBRID_NAMES[mode];
  }

  function debridDetail(mode, t2) {
    return mode === "ask" ? t2("settings.pkgAskDetail") : mode === "off" ? t2("settings.debridOffDetail") : t2("settings.debridServiceDetail", { service: DEBRID_NAMES[mode] });
  }

  // The two accounts of the Downloads page's link card: what each says of its sign-in, and its rows.
  // `account` opens a field of Archive.org's, `run` names what SettingsScreen.jsx does on a press.
  function archiveStatus(archive, t2) {
    if (archive.busy) return t2("settings.archiveSigningIn");
    if (archive.signedIn) return t2("settings.archiveSignedIn", { name: archive.screenname });
    return archive.user && archive.passwordSet ? t2("settings.archiveReady") : t2("add.notSet");
  }

  function vikingStatus(viking, t2) {
    if (viking.failed) return t2("add.vikingFailed");
    if (viking.busy) return t2("add.vikingChecking");
    if (!viking.linked) return t2("add.vikingOut");
    return t2(viking.state === "in" ? "add.vikingIn" : viking.state === "unknown" ? "add.vikingUnknown" : "add.vikingOut");
  }

  function archiveRows(archive, t2) {
    const { user, passwordSet } = archive;
    const rows = [
      { key: "user", action: "globe", label: t2("settings.archiveUser"), valueText: user || t2("add.notSet"), account: "user", initial: user },
      { key: "password", action: "controller", label: t2("settings.archivePassword"), valueText: passwordSet ? "••••••••" : t2("add.notSet"), account: "password" }
    ];
    // It stays once signed in: a row leaving under the focus would put it on "sign out".
    if (user && passwordSet) rows.push({ key: "signin", action: "check", label: t2("settings.archiveSignIn"), run: "archiveSignIn" });
    if (user || passwordSet) rows.push({ key: "signout", action: "x", label: t2("settings.archiveSignOut"), run: "archiveSignOut" });
    return rows;
  }

  function vikingRows(viking, t2) {
    const rows = [{ key: "open", action: "globe", label: t2("add.vikingOpen"), run: "vikingSignIn" }];
    if (viking.linked) rows.push(
      { key: "check", action: "check", label: t2("add.vikingCheck"), run: "vikingCheck" },
      { key: "stop", action: "x", label: t2("add.vikingStop"), run: "vikingStop" }
    );
    return rows;
  }

  /** The value a page's radio list marks as chosen. */
  function currentOf(id, values) {
    switch (id) {
      case "vibration": return values.vibration;
      case "language": return values.choice ?? "system";
      case "speed": return values.limit;
      case "connections": return values.connections;
      case "awake": return values.awakeHours;
      case "poweroff": return values.powerOff;
      case "browser": return values.browser;
      case "disk": return values.root ?? "auto";
      case "pkg": return values.mode;
      case "cleanup": return values.cleanup;
      case "debrid": return values.debrid;
      default: return null;
    }
  }

  /** What the tile under a setting's name reads. */
  function valueOf(id, ctx, t2) {
    const values = ctx.values;
    if (id === "vibration") return levelText(t2, values.vibration);
    if (id === "language") return values.choice ? localeName(values.choice) : `${t2("language.system")} · ${localeName(ctx.system)}`;
    if (id === "speed") return `${values.limit ? `${values.limit} MB/s` : t2("settings.speedUnlimited")} · ${t2("downloads.panel.connections")}: ${values.connections}`;
    if (id === "awake") return t2("settings.awakeHours", { hours: values.awakeHours });
    if (id === "poweroff") return t2(values.powerOff ? "settings.on" : "settings.off");
    if (id === "browser") return t2(`settings.browser.${values.browser}`);
    if (id === "disk") return values.root ? driveName(values.root) : t2("settings.diskAuto");
    if (id === "pkg") return t2(`settings.pkgMode.${values.mode}`);
    if (id === "cleanup") return t2(values.cleanup ? "settings.on" : "settings.off");
    if (id === "qbittorrent") return values.services.address || t2("add.notSet");
    if (id === "archive") return archiveStatus(values.archive, t2);
    if (id === "viking") return t2(values.viking.linked ? "add.vikingLinked" : "add.vikingOut");
    if (SERVICES.includes(id)) {
      const key = values.services[id];
      if (!key) return t2("add.serviceNeeds");
      return DEBRID.includes(id) ? `${mask(key)} · ${debridLabel(values.debrid, t2)}` : mask(key);
    }
    return "";
  }

  // A row is a choice when it has `value` (the radio fills in), or an action when it has `action`
  // (the icon its square carries): a phone login, a field to type, an unlink.
  function serviceRows(service, values, t2) {
    if (service === "qbittorrent") {
      const { address, user, password } = values.services;
      return [
        { key: "address", action: "globe", label: t2("add.field.address"), valueText: address || t2("add.notSet"), field: "address", initial: address },
        { key: "user", action: "controller", label: t2("add.field.user"), valueText: user || t2("add.notSet"), field: "user", initial: user },
        { key: "password", action: "controller", label: t2("add.field.password"), valueText: password ? "••••••••" : t2("add.notSet"), field: "password", initial: password }
      ];
    }
    const saved = values.services[service];
    const rows = [];
    if (PHONE.includes(service)) rows.push({ key: "phone", action: "link", label: t2("add.serviceLink"), phone: service });
    rows.push({ key: "key", action: "file", label: t2(`add.field.${service}`), valueText: saved ? mask(saved) : t2("add.notSet"), field: service, initial: saved });
    if (saved) rows.push({ key: "unlink", action: "x", label: t2("settings.unlink"), unlink: service });
    // What the service's downloads do, once it is linked: a setting of its own on the same page.
    if (saved && DEBRID.includes(service)) {
      rows[0].heading = t2("settings.account");
      rows.push(...["ask", "off", service].map((mode, index) => ({
        key: `debrid:${mode}`, value: mode, of: "debrid", heading: index ? "" : t2("settings.debridMode"),
        label: debridLabel(mode, t2), detail: debridDetail(mode, t2)
      })));
    }
    return rows;
  }

  /** The rows a setting's page lists, top to bottom. */
  function optionsOf(id, ctx, t2) {
    const values = ctx.values;
    if (id === "vibration") return LEVELS.map((level) => ({ key: `level:${level}`, label: levelText(t2, level), value: level }));
    if (id === "language") return [
      { key: "system", label: t2("language.system"), detail: localeName(ctx.system), value: "system" },
      ...LOCALES.map(({ code }) => ({ key: code, label: localeName(code), detail: t2(`language.name.${code}`), value: code }))
    ];
    // Two settings on one page (issue #180): `of` names the one a row belongs to when it is not the page's.
    if (id === "speed") return [
      ...LIMITS.map((limit, index) => ({
        key: `limit:${limit}`, value: limit,
        heading: index ? "" : t2("settings.speedLimit"),
        label: limit ? `${limit} MB/s` : t2("settings.speedUnlimited"),
        detail: limit ? "" : t2("settings.speedUnlimitedDetail")
      })),
      ...CONNECTIONS.map((count, index) => ({
        key: `connections:${count}`, value: count, of: "connections",
        heading: index ? "" : t2("downloads.panel.connections"),
        label: String(count),
        detail: index ? "" : t2("settings.connectionsMax")
      }))
    ];
    if (id === "browser") return BROWSERS.map((mode) => ({
      key: `browser:${mode}`, value: mode, label: t2(`settings.browser.${mode}`), detail: t2(`settings.browser.${mode}Detail`)
    }));
    if (id === "awake") return [...AwakeHourChoices].sort((first, second) => first - second).map((hours) => ({
      key: `awake:${hours}`, value: hours, label: t2("settings.awakeHours", { hours })
    }));
    if (id === "poweroff") return [
      { key: "on", label: t2("settings.on"), value: true },
      { key: "off", label: t2("settings.off"), value: false }
    ];
    if (id === "disk") return [
      { key: "auto", label: t2("settings.diskAuto"), detail: t2("settings.diskAutoDetail"), value: "auto" },
      ...ctx.drives.map((drive) => ({
        key: drive.root, value: drive.root, label: driveName(drive.root),
        detail: drive.total ? t2("files.free", { free: formatBytes(drive.free), total: formatBytes(drive.total) }) : ""
      }))
    ];
    if (id === "pkg") return MODES.map((mode) => ({
      key: `mode:${mode}`, value: mode, mark: mode,
      label: t2(`settings.pkgMode.${mode}`),
      detail: t2(MODE_DETAIL[mode]),
      tag: mode === "overdrive" ? t2("settings.faster") : ""
    }));
    if (id === "cleanup") return [
      { key: "on", label: t2("settings.on"), value: true },
      { key: "off", label: t2("settings.off"), detail: t2("settings.cleanupOffDetail"), value: false }
    ];
    if (SERVICES.includes(id)) return serviceRows(id, values, t2);
    if (id === "archive") return archiveRows(values.archive, t2);
    if (id === "viking") return vikingRows(values.viking, t2);
    return [];
  }

  /** The row a page's focus starts on: the chosen one, or the first. */
  function selectedIndex(id, ctx, t2) {
    const rows = optionsOf(id, ctx, t2);
    const current = currentOf(id, ctx.values);
    const found = rows.findIndex((row) => row.value !== void 0 && !row.of && row.value === current);
    return found < 0 ? 0 : found;
  }

  // "34 min" / "1 h 19 min": a 50 GB game at a speed, with the source at full speed.
  function downloadTime(limit, t2) {
    const minutes = Math.round(50e9 / (limit * 1048576) / 60);
    if (minutes < 60) return t2("settings.minutes", { n: minutes });
    return t2("settings.hoursMinutes", { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, "0") });
  }

  /**
   * The panel on the right of a page. Plain data: an eyebrow, a big line, rows (label, value, on),
   * drives (name, a bar, free of total), a sample of the app in another language, the vibration
   * preview, the marks of where a PKG goes, and the note underneath.
   */
  function sideOf(id, ctx, row, t2) {
    const values = ctx.values;
    if (row?.of === "connections") return { eyebrow: t2("downloads.panel.connections"), big: String(row.value), small: t2("settings.connectionsNote") };
    if (row?.of === "debrid") return { eyebrow: t2("settings.debridMode"), big: row.label, small: row.detail };
    const chosen = row && row.value !== void 0 ? row.value : currentOf(id, values);
    if (id === "vibration") return {
      eyebrow: t2("settings.vibrationSide"),
      preview: chosen,
      small: chosen ? t2("settings.vibrationSideOn", { level: chosen }) : t2("settings.vibrationSideOff")
    };
    if (id === "language") {
      const code = chosen === "system" ? ctx.system : chosen;
      return {
        eyebrow: t2("settings.languageSide"),
        sample: { title: ctx.titleIn(code), name: localeName(code) },
        rtl: isRTL(code),
        small: isRTL(code) ? t2("settings.languageSideRtl") : t2("settings.languageSideNote")
      };
    }
    if (id === "speed") return {
      eyebrow: t2("settings.speedSide"),
      rows: LIMITS.map((limit) => ({
        label: limit ? `${limit} MB/s` : t2("settings.speedUnlimited"),
        value: limit ? downloadTime(limit, t2) : t2("settings.speedSideBest"),
        on: limit === chosen
      })),
      small: t2("settings.speedSideNote")
    };
    if (id === "disk") return {
      eyebrow: t2("settings.diskSide"),
      drives: ctx.drives.map((drive) => ({ name: driveName(drive.root), free: drive.free, total: drive.total, on: drive.root === chosen })),
      small: chosen === "auto" ? t2("settings.diskSideAuto") : t2("settings.diskSideNote")
    };
    if (id === "pkg") return {
      eyebrow: t2("settings.pkgSide"),
      marks: chosen,
      markLabel: chosen === "console" ? t2("settings.pkgSideConsole") : chosen === "overdrive" ? t2("settings.pkgSideOverdrive") : "",
      big: t2(`settings.pkgMode.${chosen}`),
      small: t2(MODE_DETAIL[chosen])
    };
    if (id === "cleanup") return {
      eyebrow: t2("settings.cleanupSide"),
      big: t2(chosen ? "settings.on" : "settings.off"),
      small: t2(chosen ? "settings.cleanupSideOn" : "settings.cleanupSideOff")
    };
    if (id === "browser") {
      const { state, detail } = values.builtIn ?? {};
      return {
        eyebrow: t2("settings.browser"),
        big: t2(`settings.browser.${chosen}`),
        small: chosen === "console" ? t2("settings.browser.consoleDetail")
          : state === "ready" ? t2("settings.browserReady")
            : state === "failed" ? t2("settings.browserFailed", { step: detail }) : t2("settings.browserRestart")
      };
    }
    if (id === "awake") return {
      eyebrow: t2("settings.awake"),
      big: t2("settings.awakeHours", { hours: chosen }),
      small: t2("settings.awakeDetail")
    };
    if (id === "poweroff") return {
      eyebrow: t2("settings.powerOff"),
      big: t2(chosen ? "settings.on" : "settings.off"),
      small: t2(chosen ? "settings.powerOffSideOn" : "settings.powerOffSideOff")
    };
    if (id === "archive") {
      const { user, passwordSet, error } = values.archive;
      return {
        eyebrow: t2("settings.account"), big: archiveStatus(values.archive, t2),
        small: error || t2(user && passwordSet ? "settings.archiveFieldBody.password" : "settings.archiveHint")
      };
    }
    if (id === "viking") return { eyebrow: t2("settings.account"), big: vikingStatus(values.viking, t2) };
    if (id === "qbittorrent") {
      const { address, user } = values.services;
      return address
        ? { eyebrow: t2("add.qbittorrentName"), big: address, rows: user ? [{ label: t2("add.field.user"), value: user }] : [], small: t2("settings.qbitSideSet") }
        : { eyebrow: t2("add.qbittorrentName"), big: t2("add.notSet"), small: t2("add.fieldBody.address") };
    }
    if (SERVICES.includes(id)) {
      const key = values.services[id];
      if (key) return { eyebrow: t2("settings.account"), big: t2("add.phone.linked"), small: t2("settings.serviceSideLinked") };
      return {
        eyebrow: PHONE.includes(id) ? t2("add.phone.title") : t2("settings.account"),
        big: t2("add.serviceNeeds"),
        small: PHONE.includes(id) ? t2("settings.servicePhone") : t2(`add.fieldBody.${id}`)
      };
    }
    return {};
  }

export { GROUPS, ITEMS, currentOf, localeName, optionsOf, selectedIndex, sideOf, valueOf };

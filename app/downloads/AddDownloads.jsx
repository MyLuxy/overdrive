// The Downloads page's own section for downloads that do not come from the catalog (issues #107,
// #89, #20): a torrent through the user's own qBittorrent, links and magnets through TorBox,
// and a link card that opens either a pasted link or the Archive.org account whose sign-in opens
// its collections (2026-10-26: the account joined the link card, so the strip keeps three).
// A file that has to be fetched first (TorBox, qBittorrent) shows it in a dialog with
// Cancel; once the service names the file, it joins the normal queue, on the drive chosen in Settings.
//
// The strip scrolls with the list, so it is the screen that places it (useAddDownloads returns it
// beside the dialogs): a fixed strip above the list took the focus with it when the list scrolled.

import '../assets/Inter-Regular.ttf';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/index.js';
import { useNavActions } from '../state/nav.jsx';
import { downloadQueue, storageRoots } from '../state/downloads.js';
import { downloadRoot } from '../state/download-root.js';
import { qbittorrent as qbittorrentSettings, services as serviceSettings, setService, useServices } from '../state/download-services.js';
import { useArchiveAccount } from '../state/archive-account.js';
import { useVikingAccount } from '../state/viking-account.js';
import { cancellation } from '../state/download-sources.js';
import { addLink, linkInput } from '../state/link-download.js';
import { createTorbox } from '../state/torbox.js';
import { createQBittorrent } from '../state/qbittorrent.js';
import { useArchiveSignIn, useVikingSignIn } from './accounts.js';
import { vikingSummary } from './viking-status.js';
import { VikingSignIn } from './VikingSignIn.jsx';
import { URLDialog } from './URLDialog.jsx';
import { PhoneSetup } from './PhoneSetup.jsx';
import { TorboxFiles } from './TorboxFiles.jsx';
import { primaryKey } from './DownloadRow.jsx';
import { Button2 } from '../ui/Button.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { colors } from '../ui/colors.js';
import { FocusScope, Http, Text, View } from '@ps5-react/core';

  // Where a pasted file is saved: the drive chosen in Settings, when it is still there.
  function chosenRoot() {
    try {
      const roots = storageRoots();
      const remembered = downloadRoot();
      return remembered && roots.includes(remembered) ? remembered : roots[0] ?? "/data";
    } catch {
      return "/data";
    }
  }

  var CARD = { width: 430, height: 124, flexDirection: "row", alignItems: "center", gap: 18, borderRadius: 16, paddingHorizontal: 20, backgroundColor: colors.surface };
  function AddCard({ icon, title, detail, onPress, focusKey, nextFocusDown }) {
    return /* @__PURE__ */ (0, jsxs)(View, {
      focusKey, onPress, nextFocusDown,
      style: (state) => [CARD, state.focused ? { backgroundColor: colors.surface2 } : null],
      children: [
        /* @__PURE__ */ (0, jsx)(FocusRing, {}),
        /* @__PURE__ */ (0, jsx)(View, { style: { width: 58, height: 58, alignItems: "center", justifyContent: "center", borderRadius: 14, backgroundColor: colors.surface2 }, children: /* @__PURE__ */ (0, jsx)(Icon, { name: icon, size: 30, color: colors.fg }) }),
        /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 4 }, children: [
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 24, fontWeight: 600, color: colors.fg, numberOfLines: 1 }, children: title }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 19, color: colors.muted, numberOfLines: 2, lineHeight: 26 }, children: detail })
        ] })
      ]
    });
  }

  // A wait with a bar: the service is fetching the file, or the client is still downloading it.
  function Waiting({ title, detail, progress, error: error2, onCancel, onClose }) {
    const t2 = useT();
    const percent = Math.max(0, Math.min(1, progress));
    return /* @__PURE__ */ (0, jsx)(FocusScope, {
      trap: true, autoFocus: true,
      onBack: () => {
        if (error2) onClose();
        else onCancel();
        return true;
      },
      children: /* @__PURE__ */ (0, jsx)(View, { style: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000f2" }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { width: 900, gap: 26, borderRadius: 18, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, padding: 44 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 31, fontWeight: 600, color: colors.fg, lineHeight: 42 }, children: title }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 22, color: error2 ? colors.fg : colors.muted, lineHeight: 32 }, children: error2 || detail }),
        error2 ? null : /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 12 }, children: [
          /* @__PURE__ */ (0, jsx)(View, { style: { width: 812, height: 8, borderRadius: 4, backgroundColor: colors.surface3 }, children: /* @__PURE__ */ (0, jsx)(View, { style: { width: Math.round(812 * percent), height: 8, borderRadius: 4, backgroundColor: colors.fg } }) }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: colors.muted }, children: t2("add.percent", { percent: String(Math.round(percent * 100)) }) })
        ] }),
        /* @__PURE__ */ (0, jsx)(View, { style: { flexDirection: "row", gap: 12 }, children: error2
          ? /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.close"), onPress: onClose, autoFocus: true })
          : /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.cancel"), variant: "outline", onPress: onCancel, autoFocus: true }) })
      ] }) })
    });
  }

  // The frame every dialog here shares: a modal over the page, Back leaving it.
  function Dialog({ width = 980, onBack, children }) {
    return /* @__PURE__ */ (0, jsx)(FocusScope, {
      trap: true, autoFocus: true,
      onBack: () => {
        onBack();
        return true;
      },
      children: /* @__PURE__ */ (0, jsx)(View, { style: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000f2" }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { width, gap: 20, borderRadius: 18, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, padding: 44 }, children }) })
    });
  }

  function serviceName(t2, service) {
    return t2(`add.${service}Name`);
  }

  // The guided setup behind the qBittorrent card: its fields, the first time the card is pressed and
  // whenever the user asks to change them. What is already saved shows as it is; Continue goes on.
  // TorBox has its own (PhoneSetup.jsx): a QR code, with the typed key beside it.
  function SetupDialog({ service, onField, onDone, onCancel }) {
    const t2 = useT();
    const services = useServices();
    const rows = [
      { field: "address", icon: "globe", title: t2("add.address"), value: services.address },
      { field: "user", icon: "controller", title: t2("add.user"), value: services.user },
      { field: "password", icon: "controller", title: t2("add.password"), value: services.password ? "••••••••" : "" }
    ];
    return /* @__PURE__ */ (0, jsxs)(Dialog, { onBack: onCancel, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: colors.fg }, children: t2("add.setupTitle", { service: serviceName(t2, service) }) }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: colors.muted, lineHeight: 30 }, children: t2("add.setupBody") }),
      // Whoever has no client at all can still send a magnet to TorBox, from its own card.
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: colors.subtle, lineHeight: 28 }, children: t2("add.setupClientHint") }),
      rows.map((row) => /* @__PURE__ */ (0, jsxs)(View, {
        focusKey: `downloads:setup:${row.field}`,
        onPress: () => onField(row.field),
        style: (state) => [{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 12, paddingHorizontal: 16, height: 64, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
        children: [
          /* @__PURE__ */ (0, jsx)(FocusRing, {}),
          /* @__PURE__ */ (0, jsx)(Icon, { name: row.icon, size: 20, color: colors.muted }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { flex: 1, fontFamily: "Inter-Regular", fontSize: 22, color: colors.fg }, children: row.title }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: row.value ? colors.fg : colors.subtle, numberOfLines: 1, ellipsizeMode: "head" }, children: row.value || t2("add.notSet") })
        ]
      }, row.field)),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 12, paddingTop: 4 }, children: [
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.continue"), focusKey: "downloads:setup:done", autoFocus: true, onPress: onDone }),
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.cancel"), variant: "outline", onPress: onCancel })
      ] })
    ] });
  }

  // A card whose service is already set up asks before touching what is saved.
  function AskDialog({ service, onContinue, onChange, onCancel }) {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsxs)(Dialog, { width: 900, onBack: onCancel, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 32, fontWeight: 600, color: colors.fg }, children: t2("add.configuredTitle", { service: serviceName(t2, service) }) }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: colors.muted, lineHeight: 30 }, children: t2("add.configuredBody") }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 12, paddingTop: 4 }, children: [
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.continue"), focusKey: "downloads:ask:continue", autoFocus: true, onPress: onContinue }),
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.modify"), icon: "settings", variant: "outline", onPress: onChange }),
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.cancel"), variant: "ghost", onPress: onCancel })
      ] })
    ] });
  }

  // The link card asks which kind of link first: one pasted from anywhere, or an item of Archive.org's
  // collections, which opens only with the account (state/archive-account.js). Two tiles, so the card
  // stays one thing and the strip keeps three.
  function LinkDialog({ account, viking, onPaste, onArchive, onViking, onCancel }) {
    const t2 = useT();
    // Its tile says when the sign-in has ended.
    (0, useEffect)(() => {
      void viking.check();
    }, []);
    return /* @__PURE__ */ (0, jsxs)(Dialog, { width: 1260, onBack: onCancel, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: colors.fg }, children: t2("add.link") }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 14 }, children: [
        /* @__PURE__ */ (0, jsxs)(View, {
          focusKey: "downloads:link:paste",
          onPress: onPaste,
          style: (state) => [{ width: 380, alignItems: "center", gap: 12, borderRadius: 14, paddingVertical: 24, paddingHorizontal: 20, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
          children: [
            /* @__PURE__ */ (0, jsx)(FocusRing, {}),
            /* @__PURE__ */ (0, jsx)(Icon, { name: "link", size: 52, color: colors.fg }),
            /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: colors.fg }, children: t2("add.linkTitle") }),
            /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: colors.muted, textAlign: "center" }, children: t2("add.linkDetail") })
          ]
        }),
        /* @__PURE__ */ (0, jsxs)(View, {
          focusKey: "downloads:link:archive",
          onPress: onArchive,
          style: (state) => [{ width: 380, alignItems: "center", gap: 12, borderRadius: 14, paddingVertical: 24, paddingHorizontal: 20, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
          children: [
            /* @__PURE__ */ (0, jsx)(FocusRing, {}),
            /* @__PURE__ */ (0, jsx)(Icon, { name: "archive", size: 52, color: colors.fg }),
            /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: colors.fg }, children: t2("add.archive") }),
            /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: account.passwordSet ? colors.fg : colors.subtle, textAlign: "center" }, children: t2(account.passwordSet ? "add.archiveDetail" : "add.archiveSetup") })
          ]
        }),
        /* @__PURE__ */ (0, jsx)(TorboxTile, { focusKey: "downloads:link:viking", icon: "viking", title: t2("add.viking"), detail: t2(viking.expired ? "add.vikingExpired" : viking.linked ? "add.vikingLinked" : "add.vikingDetail"), onPress: onViking })
      ] })
    ] });
  }

  // The TorBox card once the account is linked: the files it already holds (TorboxFiles.jsx, issue
  // #191), or a link for it to fetch. The account itself is changed from here too.
  function TorboxTile({ focusKey, icon, title, detail, onPress, autoFocus }) {
    return /* @__PURE__ */ (0, jsxs)(View, {
      focusKey, onPress, autoFocus,
      style: (state) => [{ width: 380, alignItems: "center", gap: 12, borderRadius: 14, paddingVertical: 24, paddingHorizontal: 20, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
      children: [
        /* @__PURE__ */ (0, jsx)(FocusRing, {}),
        /* @__PURE__ */ (0, jsx)(Icon, { name: icon, size: 52, color: colors.fg }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: colors.fg }, children: title }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: colors.muted, textAlign: "center" }, children: detail })
      ]
    });
  }
  function TorboxDialog({ onFiles, onPaste, onChange, onCancel }) {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsxs)(Dialog, { width: 900, onBack: onCancel, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: colors.fg }, children: t2("add.torboxName") }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 14 }, children: [
        /* @__PURE__ */ (0, jsx)(TorboxTile, { focusKey: "downloads:torbox:files", autoFocus: true, icon: "torbox", title: t2("add.cloud"), detail: t2("add.cloudDetail"), onPress: onFiles }),
        /* @__PURE__ */ (0, jsx)(TorboxTile, { focusKey: "downloads:torbox:paste", icon: "link", title: t2("add.linkTitle"), detail: t2("add.debridDetail"), onPress: onPaste })
      ] }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 12, paddingTop: 4 }, children: [
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.modify"), icon: "settings", variant: "outline", onPress: onChange }),
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.cancel"), variant: "ghost", onPress: onCancel })
      ] })
    ] });
  }

  // The client a route names, built around what is saved for it: TorBox, or the qBittorrent on the
  // home network.
  function preparer(route, settings) {
    if (route === "torbox") return createTorbox({ http: Http, key: settings.torbox });
    return createQBittorrent({ http: Http, ...qbittorrentSettings() });
  }

  // Hands the link to the service and waits; the file joins the queue as soon as it names one.
  function RunDialog({ route, value, onAdded, onClose }) {
    const t2 = useT();
    const [state, setState] = useState({ progress: 0, error: "" });
    const token = useRef(null);
    (0, useEffect)(() => {
      const cancel = cancellation();
      token.current = cancel;
      let live = true;
      const settings = serviceSettings();
      const progress = (report) => {
        if (live) setState((old) => ({ ...old, progress: report.progress }));
      };
      void (async () => {
        try {
          const prepared = await preparer(route, settings).prepare(value, { onProgress: progress, signal: cancel.signal });
          if (!live) return;
          const id = addLink(downloadQueue(), { ...prepared, title: prepared.filename, root: chosenRoot() });
          live = false;
          onAdded(id);
        } catch (error2) {
          if (live) setState({ progress: 0, error: error2.message });
        }
      })();
      return () => {
        live = false;
        cancel.cancel();
      };
    }, [route, value]);

    const service = serviceName(t2, route);
    return /* @__PURE__ */ (0, jsx)(Waiting, {
      title: t2("add.waitTitle", { service }),
      detail: t2("add.waitDetail", { service }),
      progress: state.progress,
      error: state.error,
      onCancel: () => {
        if (token.current) token.current.cancel();
        onClose();
      },
      onClose
    });
  }

  // The Archive.org account (2026-10-25): the collections' restricted items answer HTTP 401 unless
  // the app signs in (state/archive-account.js). It sits with the download services: the email and
  // the password are saved on the console, the cookies live for this launch only.
  function ArchiveDialog({ account, onEdit, onClose }) {
    const t2 = useT();
    const { busy, error: error2, signIn, signOut } = useArchiveSignIn(account);
    const { passwordSet } = account;
    // What the line under the rows says: the attempt, its failure, the session, or what is missing.
    const status = busy ? t2("settings.archiveSigningIn") : error2 || (account.signedIn
      ? t2("settings.archiveSignedIn", { name: account.screenname })
      : passwordSet ? t2("settings.archiveReady") : t2("settings.archiveHint"));
    const rows = [
      { field: "user", icon: "globe", title: t2("settings.archiveUser"), value: account.user, empty: !account.user },
      { field: "password", icon: "controller", title: t2("settings.archivePassword"), value: passwordSet ? "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" : "", empty: !passwordSet }
    ];
    return /* @__PURE__ */ (0, jsxs)(Dialog, { width: 900, onBack: onClose, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: colors.fg }, children: t2("settings.archive") }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: colors.muted, lineHeight: 30 }, children: t2("settings.archiveDetail") }),
      rows.map((row) => /* @__PURE__ */ (0, jsxs)(View, {
        focusKey: `downloads:archive:${row.field}`,
        onPress: () => onEdit(row.field),
        style: (state) => [{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 12, paddingHorizontal: 16, height: 64, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
        children: [
          /* @__PURE__ */ (0, jsx)(FocusRing, {}),
          /* @__PURE__ */ (0, jsx)(Icon, { name: row.icon, size: 20, color: colors.muted }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { flex: 1, fontFamily: "Inter-Regular", fontSize: 22, color: colors.fg }, children: row.title }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: row.empty ? colors.subtle : colors.fg, numberOfLines: 1, ellipsizeMode: "head" }, children: row.value || t2("settings.archiveNotSet") })
        ]
      }, row.field)),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: error2 ? colors.warn : account.signedIn ? colors.ok : colors.muted, lineHeight: 28 }, children: status }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingTop: 4 }, children: [
        passwordSet && !account.signedIn ? /* @__PURE__ */ (0, jsx)(Button2, { label: t2("settings.archiveSignIn"), focusKey: "downloads:archive:signin", autoFocus: true, onPress: busy ? void 0 : signIn }) : null,
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("hints.close"), variant: "outline", onPress: onClose }),
        passwordSet ? /* @__PURE__ */ (0, jsx)(Button2, { label: t2("settings.archiveSignOut"), variant: "ghost", onPress: signOut }) : null
      ] })
    ] });
  }

  // The VikingFile account (issue #224): its sign-in is the site's own page, in the browser inside
  // Overdrive, which then uses that session (state/viking-account.js).
  function VikingDialog({ viking, onClose }) {
    const t2 = useT();
    const { busy, failed, open, check, signIn, close } = useVikingSignIn(viking);
    (0, useEffect)(() => {
      if (viking.linked) void check();
    }, []);
    if (open) return /* @__PURE__ */ (0, jsx)(VikingSignIn, { onClose: close });
    const { line, notes, tone, alert } = vikingSummary({ ...viking, busy, failed });
    return /* @__PURE__ */ (0, jsxs)(Dialog, { width: 900, onBack: onClose, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: colors.fg }, children: t2("add.viking") }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: colors.muted, lineHeight: 30 }, children: t2("add.vikingBody") }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 24, fontWeight: 600, color: colors[tone] ?? colors.fg, lineHeight: 32 }, children: t2(line) }),
      notes.length ? /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: alert ? colors.warn : colors.muted, lineHeight: 28 }, children: notes.map((key) => t2(key)).join(" ") }) : null,
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", flexWrap: "wrap", gap: 12, paddingTop: 4 }, children: [
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2(viking.linked ? "add.vikingAgain" : "add.vikingOpen"), focusKey: "downloads:viking:open", autoFocus: true, variant: tone === "ok" ? "outline" : void 0, onPress: signIn }),
        viking.linked && !viking.here ? /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.vikingCheck"), focusKey: "downloads:viking:check", variant: "outline", onPress: busy ? void 0 : check }) : null,
        /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.close"), variant: "outline", onPress: onClose }),
        viking.linked ? /* @__PURE__ */ (0, jsx)(Button2, { label: t2("add.vikingStop"), variant: "ghost", onPress: () => {
          viking.unlink();
          onClose();
        } }) : null
      ] })
    ] });
  }

  // The strip and its dialogs. The strip belongs in the page's list, where it scrolls with it, and
  // the dialogs above everything: the screen asks for both.
  function useAddDownloads({ onAdded, down } = {}) {
    const t2 = useT();
    const services = useServices();
    const account = useArchiveAccount();
    const viking = useVikingAccount();
    const { focusLater } = useNavActions();
    const [dialog, setDialog] = useState(null);
    // { kind: "linkChoose" | "link" | "torrent" | "debrid" | "torbox" | "torboxFiles" | "setup" | "ask" | "run" | "field" | "archive" | "archiveField" | "viking", ... }
    // A URL dialog closes itself once its submit returns: a submit that opened the next dialog has
    // already replaced it by then, and this leaves that one alone.
    const closeIf = (kind) => setDialog((current) => current && current.kind === kind ? null : current);

    const add = (file) => {
      const id = addLink(downloadQueue(), { url: file.url, filename: file.filename, headers: file.headers, sizeBytes: file.sizeBytes, title: file.filename, root: chosenRoot() });
      if (onAdded) onAdded(id);
      else focusLater(primaryKey(id));
    };

    // What comes after a setup or a question: the pasted value goes on to its service, and a card
    // pressed on its own opens its own URL dialog.
    const next2 = (next) => {
      if (next.value != null) open(next.kind, next.value, next.service);
      else setDialog({ kind: next.kind, service: next.service });
    };

    // A magnet pasted anywhere goes through a service: the queue cannot fetch one itself.
    const open = (kind, value, service) => {
      const parsed = linkInput(value);
      if (kind !== "torrent" && kind !== "debrid" && parsed.kind === "magnet") kind = "torrent";
      if (kind === "torrent") {
        // This card is the client's: a magnet or a .torrent link, fetched by qBittorrent. TorBox's
        // card is its own, and never takes a torrent on this one's behalf.
        const torrent = /\.torrent(?:[?#]|$)/i.test(parsed.value);
        if (parsed.kind !== "magnet" && !torrent) throw new Error(t2("add.magnetOnly"));
        if (!services.address) {
          // Nothing is set up yet: the guide asks for the client, then carries on with the link.
          setDialog({ kind: "setup", service: "qbittorrent", next: { kind: "torrent", value: parsed.value } });
          return;
        }
        setDialog({ kind: "run", route: "qbittorrent", value: parsed.value });
        return;
      }
      if (kind === "debrid") {
        // TorBox takes a magnet or a host link; only qBittorrent fetches a .torrent file.
        if (/\.torrent(?:[?#]|$)/i.test(parsed.value) && parsed.kind !== "magnet") throw new Error(t2("add.torrentLinkNeedsClient"));
        if (!services[service]) {
          setDialog({ kind: "setup", service, next: { kind: "debrid", service, value: parsed.value } });
          return;
        }
        setDialog({ kind: "run", route: service, value: parsed.value });
        return;
      }
      // A plain link: the queue fetches it, through the host's own resolver when it knows the host.
      add({ url: parsed.value, filename: parsed.name });
    };

    // The torrent card: its client's guided setup the first time, a "change it?" question after.
    const card = () => {
      const next3 = { kind: "torrent" };
      setDialog(services.address ? { kind: "ask", service: "qbittorrent", next: next3 } : { kind: "setup", service: "qbittorrent", next: next3 });
    };

    // The TorBox card: linking the account the first time, then its files or a link.
    const torboxCard = () => {
      const next3 = { kind: "torbox", service: "torbox" };
      setDialog(services.torbox ? next3 : { kind: "setup", service: "torbox", next: next3 });
    };

    // The fields of a service, opened from its setup.
    const field = (name, from) => {
      const values = {
        torbox: services.torbox,
        address: services.address, user: services.user, password: services.password
      };
      const service = from?.service ?? (name === "torbox" ? name : "qbittorrent");
      setDialog({ kind: "field", field: name, value: values[name] || "", service, next: from?.next });
    };

    // Continue from a setup: a service with nothing in it asks for its main field first.
    const setupDone = (service, next3) => {
      const settings = serviceSettings();
      const main = service === "qbittorrent" ? "address" : service;
      if (!settings[main]) return field(main, { service, next: next3 });
      next2(next3);
    };

    const strip = /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 14 }, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { paddingHorizontal: 6, fontFamily: "Inter-Regular", fontSize: 20, fontWeight: 600, color: colors.subtle, letterSpacing: 1 }, children: t2("add.title") }),
      // The focus ring is drawn 7 px outside the card, and the scroll view clips what it has no room
      // for: the first card sat flush with its left edge, so the ring was cut and looked broken.
      // Down goes to the first row of the list, which the D-pad used to pass over for the panel on the
      // right: it was the nearer thing below, not the one the player meant (2026-10-25).
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 14, paddingLeft: 12 }, children: [
        /* @__PURE__ */ (0, jsx)(AddCard, { icon: "link", title: t2("add.link"), detail: t2("add.linkCardDetail"), focusKey: "downloads:add:link", nextFocusDown: down, onPress: () => setDialog({ kind: "linkChoose" }) }),
        /* @__PURE__ */ (0, jsx)(AddCard, { icon: "qbittorrent", title: t2("add.torrent"), detail: services.address ? t2("add.torrentDetail") : t2("add.torrentSetup"), focusKey: "downloads:add:torrent", nextFocusDown: down, onPress: card }),
        /* @__PURE__ */ (0, jsx)(AddCard, { icon: "torbox", title: t2("add.torboxName"), detail: t2(services.torbox ? "add.debridDetail" : "add.serviceNeeds"), focusKey: "downloads:add:debrid", nextFocusDown: down, onPress: torboxCard })
      ] })
    ] });

    const dialogs = /* @__PURE__ */ (0, jsxs)(Fragment, { children: [
      dialog && dialog.kind === "linkChoose" ? /* @__PURE__ */ (0, jsx)(LinkDialog, {
        account, viking,
        onPaste: () => setDialog({ kind: "link" }),
        onArchive: () => setDialog({ kind: "archive" }),
        onViking: () => setDialog({ kind: "viking" }),
        onCancel: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "link" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2("add.linkTitle"), detail: t2("add.linkBody"), initial: "",
        submit: (value) => open("link", value), onClose: () => closeIf("link")
      }) : null,
      dialog && dialog.kind === "torrent" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2("add.torrentTitle"), detail: t2("add.torrentBody"), initial: "magnet:?xt=urn:btih:",
        submit: (value) => open("torrent", value), onClose: () => closeIf("torrent")
      }) : null,
      dialog && dialog.kind === "debrid" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: serviceName(t2, dialog.service),
        detail: t2("add.debridBody", { service: serviceName(t2, dialog.service) }),
        initial: "",
        submit: (value) => open("debrid", value, dialog.service),
        onClose: () => closeIf("debrid")
      }) : null,
      dialog && dialog.kind === "field" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2(`add.field.${dialog.field}`), detail: t2(`add.fieldBody.${dialog.field}`), initial: dialog.value, sensitive: !["address", "user"].includes(dialog.field),
        // This dialog's own close already goes back to the setup it came from, saved or not.
        submit: (value) => {
          setService(dialog.field, value);
          setDialog({ kind: "setup", service: dialog.service, next: dialog.next });
        },
        onClose: () => setDialog({ kind: "setup", service: dialog.service, next: dialog.next })
      }) : null,
      dialog && dialog.kind === "setup" && dialog.service === "torbox" ? /* @__PURE__ */ (0, jsx)(PhoneSetup, {
        service: dialog.service,
        onField: (name) => field(name, dialog),
        onDone: () => setupDone(dialog.service, dialog.next),
        onCancel: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "setup" && dialog.service !== "torbox" ? /* @__PURE__ */ (0, jsx)(SetupDialog, {
        service: dialog.service,
        onField: (name) => field(name, dialog),
        onDone: () => setupDone(dialog.service, dialog.next),
        onCancel: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "ask" ? /* @__PURE__ */ (0, jsx)(AskDialog, {
        service: dialog.service,
        onContinue: () => next2(dialog.next),
        onChange: () => setDialog({ kind: "setup", service: dialog.service, next: dialog.next }),
        onCancel: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "torbox" ? /* @__PURE__ */ (0, jsx)(TorboxDialog, {
        onFiles: () => setDialog({ kind: "torboxFiles" }),
        onPaste: () => setDialog({ kind: "debrid", service: "torbox" }),
        onChange: () => setDialog({ kind: "setup", service: "torbox", next: { kind: "torbox", service: "torbox" } }),
        onCancel: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "torboxFiles" ? /* @__PURE__ */ (0, jsx)(TorboxFiles, {
        onAdded: (id) => {
          setDialog(null);
          focusLater(primaryKey(id));
        },
        onClose: () => setDialog({ kind: "torbox", service: "torbox" })
      }) : null,
      dialog && dialog.kind === "run" ? /* @__PURE__ */ (0, jsx)(RunDialog, {
        route: dialog.route, value: dialog.value,
        onAdded: (id) => {
          setDialog(null);
          focusLater(primaryKey(id));
        },
        onClose: () => setDialog(null)
      }) : null,
      // The Archive.org account, behind the link card: the rows open the keyboard here, and the
      // dialog comes back once the field is saved or left alone. Closing it closes the page's flow.
      dialog && dialog.kind === "archive" ? /* @__PURE__ */ (0, jsx)(ArchiveDialog, {
        account,
        onEdit: (field) => setDialog({ kind: "archiveField", field }),
        onClose: () => setDialog(null)
      }) : null,
      dialog && dialog.kind === "viking" ? /* @__PURE__ */ (0, jsx)(VikingDialog, { viking, onClose: () => setDialog(null) }) : null,
      dialog && dialog.kind === "archiveField" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2(dialog.field === "user" ? "settings.archiveUser" : "settings.archivePassword"),
        detail: t2(`settings.archiveFieldBody.${dialog.field}`),
        initial: dialog.field === "user" ? account.user : "",
        secret: dialog.field === "password",
        confirm: t2("settings.archiveSave"),
        submit: (value) => {
          account.setField(dialog.field, value);
          setDialog({ kind: "archive" });
        },
        onClose: () => setDialog({ kind: "archive" })
      }) : null
    ] });

    return { strip, dialogs };
  }

export { useAddDownloads };

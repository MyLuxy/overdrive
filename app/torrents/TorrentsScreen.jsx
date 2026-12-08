// ../pub-game-store/native/torrents/TorrentsScreen.jsx
// The Torrents tab: the console asks the trackers itself (state/torrent-search.js) and shows the
// swarms it found, strongest seeders first. The built-in downloader (state/torrent-engine.js)
// takes the magnet from here once it lands; until then the magnet is shown with a QR a phone can
// scan, so the tab is useful on its own.

import '../assets/Inter-Regular.ttf';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { useEffect, useRef, useState } from 'react';
import { URLDialog } from '../downloads/URLDialog.jsx';
import { useT } from '../i18n/index.js';
import { formatBytes } from '../state/size.js';
import { createApibaySource, createTorrentSearch, speedClass } from '../state/torrent-search.js';
import { Button2 } from '../ui/Button.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { QRCode } from '../ui/QRCode.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { colors } from '../ui/colors.js';
import { FocusScope, Http, ScrollView, Text, View, useIsFocused } from '@ps5-react/core';

  var META = { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", numberOfLines: 1, ellipsizeMode: "tail" };
  var SPEED_TINT = { high: colors.ok, medium: colors.warn, low: colors.muted };

  function ResultFace({ result }) {
    const t2 = useT();
    const speed = speedClass(result.seeds);
    const tint = SPEED_TINT[speed];
    return /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 6 }, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail" }, children: result.title }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 18 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: META, children: result.size ? formatBytes(result.size) : t2("torrents.size.unknown") }),
        /* @__PURE__ */ (0, jsx)(Text, { style: META, children: t2("torrents.swarm", { seeds: result.seeds, peers: result.peers }) }),
        /* @__PURE__ */ (0, jsx)(View, { style: { borderRadius: 4, backgroundColor: "#212125", paddingHorizontal: 9, paddingVertical: 2 }, children: /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: tint, lineHeight: 24 }, children: t2(`torrents.speed.${speed}`) }) }),
        /* @__PURE__ */ (0, jsx)(Text, { style: [META, { flex: 1, textAlign: "right" }], children: result.sourceName })
      ] })
    ] });
  }

  function ResultRow({ result, onPress }) {
    return /* @__PURE__ */ (0, jsx)(View, {
      focusKey: `torrents:row:${result.hash}`,
      onPress,
      style: (state) => [{ borderRadius: 12, backgroundColor: "#17171a", paddingHorizontal: 18, paddingVertical: 14 }, state.focused ? { backgroundColor: "#212125" } : null],
      children: /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 14 }, children: [
        /* @__PURE__ */ (0, jsx)(FocusRing, {}),
        /* @__PURE__ */ (0, jsx)(Icon, { name: "magnet", size: 20, color: colors.muted }),
        /* @__PURE__ */ (0, jsx)(ResultFace, { result })
      ] })
    });
  }

  // The magnet the search assembled, as text and as a QR a phone reads off the TV. The native
  // engine's dialog replaces this one; the row's press already names the handoff point.
  function MagnetDialog({ result, onClose }) {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsx)(FocusScope, { trap: true, autoFocus: true, onBack: () => {
      onClose();
      return true;
    }, children: /* @__PURE__ */ (0, jsx)(View, { style: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000f2" }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { width: 1000, gap: 22, borderRadius: 18, borderWidth: 2, borderColor: "#2a2a2f", backgroundColor: "#17171a", padding: 48, alignItems: "center" }, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, color: "#f2f2f3", lineHeight: 44 }, children: t2("torrents.magnet.title") }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { width: 900, fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: "#f2f2f3", numberOfLines: 2, ellipsizeMode: "tail", textAlign: "center", lineHeight: 32 }, children: result.title }),
      /* @__PURE__ */ (0, jsx)(QRCode, { text: result.magnet, size: 340 }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { width: 900, fontFamily: "Inter-Regular", fontSize: 16, color: "#8a8a94", numberOfLines: 4, ellipsizeMode: "tail", textAlign: "center", lineHeight: 22 }, children: result.magnet }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { width: 900, fontFamily: "Inter-Regular", fontSize: 21, color: "#a3a3ab", textAlign: "center", lineHeight: 30 }, children: t2("torrents.magnet.body") }),
      /* @__PURE__ */ (0, jsx)(Button2, { label: t2("torrents.close"), onPress: onClose })
    ] }) }) });
  }

  function TorrentsScreen({ onBack }) {
    const t2 = useT();
    const [service] = (0, useState)(() => createTorrentSearch({ sources: [createApibaySource({ http: Http })] }));
    const [query, setQuery] = (0, useState)("");
    const [state, setState] = (0, useState)({ searching: false, searched: false, results: [], errors: [] });
    const [dialog, setDialog] = (0, useState)(null);
    const seq = (0, useRef)(0);
    // The tab's first question is the search itself, so the keyboard opens with it.
    (0, useEffect)(() => {
      setDialog({ kind: "query" });
    }, []);
    const run = (text) => {
      const n = ++seq.current;
      setState((old) => ({ ...old, searching: true, errors: [] }));
      service.search(text).then(({ results, errors }) => {
        if (seq.current !== n) return;
        setState({ searching: false, searched: true, results, errors });
      }).catch((error2) => {
        if (seq.current !== n) return;
        setState({ searching: false, searched: true, results: [], errors: [{ source: "", sourceName: "", message: error2.message }] });
      });
    };
    const submit = (value) => {
      const text = String(value ?? "").trim();
      if (!text) throw new Error(t2("torrents.query.required"));
      setQuery(text);
      run(text);
    };
    return /* @__PURE__ */ (0, jsxs)(View, { style: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, paddingHorizontal: 96, paddingTop: 8, gap: 20 }, children: [
      /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 6 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: "#f2f2f3" }, children: t2("torrents.title") }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", lineHeight: 28 }, children: t2("torrents.lead") })
      ] }),
      /* @__PURE__ */ (0, jsx)(View, {
        focusKey: "torrents:query",
        autoFocus: true,
        onPress: () => setDialog({ kind: "query" }),
        style: (state2) => [{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 12, backgroundColor: "#17171a", paddingHorizontal: 18, height: 72 }, state2.focused ? { backgroundColor: "#212125" } : null],
        children: /* @__PURE__ */ (0, jsxs)(Fragment, { children: [
          /* @__PURE__ */ (0, jsx)(FocusRing, {}),
          /* @__PURE__ */ (0, jsx)(Icon, { name: "search", size: 20, color: colors.muted }),
          /* @__PURE__ */ (0, jsx)(Text, { style: query ? { fontFamily: "Inter-Regular", fontSize: 23, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail" } : { fontFamily: "Inter-Regular", fontSize: 23, color: "#8a8a94", numberOfLines: 1, ellipsizeMode: "tail" }, children: query || t2("torrents.query.placeholder") })
        ] })
      }),
      state.searching ? /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 12 }, children: [
        /* @__PURE__ */ (0, jsx)(Spinner, { size: 26 }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94" }, children: t2("torrents.searching") })
      ] }) : null,
      /* @__PURE__ */ (0, jsx)(ScrollView, { style: { flex: 1 }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 10, paddingBottom: 24 }, children: [
        ...state.results.map((result) => /* @__PURE__ */ (0, jsx)(ResultRow, { result, onPress: () => setDialog({ kind: "magnet", result }) }, result.hash)),
        state.searched && !state.searching && !state.results.length ? /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: "#8a8a94", lineHeight: 30 }, children: t2("torrents.empty") }) : null,
        ...state.errors.map((failure, index) => /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: colors.warn, lineHeight: 26 }, children: failure.sourceName ? t2("torrents.sourceFailed", { source: failure.sourceName, message: failure.message }) : failure.message }, `error:${index}`))
      ] }) }),
      dialog?.kind === "query" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2("torrents.search.title"),
        detail: t2("torrents.search.body"),
        initial: query,
        submit,
        onClose: () => setDialog(null)
      }) : null,
      dialog?.kind === "magnet" ? /* @__PURE__ */ (0, jsx)(MagnetDialog, { result: dialog.result, onClose: () => setDialog(null) }) : null
    ] });
  }

export { TorrentsScreen };

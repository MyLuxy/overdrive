// How a game downloads when a debrid service is linked and can fetch the chosen source: from the source
// itself, or through the service, which gives a direct link (no check in the browser). Shown only then,
// and drawn as the PKG question (StreamChoiceDialog.jsx). "Remember" answers it from then on; Settings
// can change it again.

import '../assets/Inter-Regular.ttf';
import { jsx, jsxs } from 'react/jsx-runtime';
import { useEffect, useState } from 'react';
import { useT } from '../i18n/index.js';
import { DEBRID_NAMES } from '../state/debrid-hosts.js';
import { setDebridMode } from '../state/debrid-mode.js';
import { useNavActions } from '../state/nav.jsx';
import { formatBytes } from '../state/size.js';
import { Cover } from '../ui/Cover.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { LogoMark } from '../ui/Logo.jsx';
import { colors } from '../ui/colors.js';
import { FocusScope, Text, View } from '@ps5-react/core';

  var TEXT = { fontFamily: "Inter-Regular", color: colors.fg };

  function Option({ focusKey, mark, title, body, onPress }) {
    return /* @__PURE__ */ (0, jsxs)(View, {
      focusKey, onPress,
      style: (state) => [{ position: "relative", flex: 1, gap: 16, borderRadius: 20, padding: 32, backgroundColor: colors.surface2 }, state.focused ? { backgroundColor: colors.surface3 } : null],
      children: [
        /* @__PURE__ */ (0, jsx)(FocusRing, {}),
        /* @__PURE__ */ (0, jsx)(View, { style: { width: 96, height: 96, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: colors.surface3 }, children: mark }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 30, fontWeight: 600, lineHeight: 38 }, children: title }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 21, color: colors.muted, lineHeight: 31 }, children: body })
      ]
    });
  }

  function DebridChoiceDialog({ game, release, service, submit, onClose }) {
    const t2 = useT();
    const [remember, setRemember] = (0, useState)(false);
    const { focusLater } = useNavActions();
    (0, useEffect)(() => {
      focusLater("debrid:none");
    }, []);
    const pick = (use) => {
      if (remember) setDebridMode(use ? service : "off");
      submit(use, onClose);
    };
    const size = release?.sizeBytes ? formatBytes(release.sizeBytes) : "";
    return /* @__PURE__ */ (0, jsx)(FocusScope, {
      trap: true, autoFocus: true,
      onBack: () => {
        onClose();
        return true;
      },
      onAction: () => true,
      children: /* @__PURE__ */ (0, jsx)(View, { style: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000d9" }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { width: 1240, gap: 30, borderRadius: 24, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 56, paddingTop: 44, paddingBottom: 36 }, children: [
        /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 24 }, children: [
          /* @__PURE__ */ (0, jsx)(Cover, { game, label: false, style: { width: 84, height: 84, borderRadius: 12, overflow: "hidden" } }),
          /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 4 }, children: [
            /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 40, fontWeight: 600, letterSpacing: -1, lineHeight: 48 }, children: t2("stream.title") }),
            /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 21, color: colors.muted, numberOfLines: 1, ellipsizeMode: "tail" }, children: [game.title, release.provider, size].filter(Boolean).join(" \xB7 ") })
          ] })
        ] }),
        /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 24 }, children: [
          /* @__PURE__ */ (0, jsx)(Option, { focusKey: "debrid:none", mark: /* @__PURE__ */ (0, jsx)(LogoMark, { size: 44, color: colors.fg }), title: t2("debrid.none.title"), body: t2("debrid.none.body"), onPress: () => pick(false) }),
          /* @__PURE__ */ (0, jsx)(Option, { focusKey: `debrid:${service}`, mark: /* @__PURE__ */ (0, jsx)(Icon, { name: service, size: 48, color: colors.fg }), title: DEBRID_NAMES[service], body: t2("debrid.body"), onPress: () => pick(true) })
        ] }),
        /* @__PURE__ */ (0, jsxs)(View, {
          focusKey: "debrid:remember",
          onPress: () => setRemember(!remember),
          style: (state) => [{ position: "relative", flexDirection: "row", alignItems: "center", gap: 18, borderRadius: 14, marginHorizontal: -16, paddingHorizontal: 16, paddingVertical: 12 }, state.focused ? { backgroundColor: colors.surface2 } : null],
          children: [
            /* @__PURE__ */ (0, jsx)(FocusRing, {}),
            /* @__PURE__ */ (0, jsx)(View, { style: { width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 8, borderWidth: 2, borderColor: remember ? colors.fg : colors.subtle, backgroundColor: remember ? colors.fg : "transparent" }, children: remember ? /* @__PURE__ */ (0, jsx)(Icon, { name: "check", size: 22, color: colors.accentFg }) : null }),
            /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 2 }, children: [
              /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 22, fontWeight: 600 }, children: t2("stream.remember") }),
              /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 19, color: colors.subtle }, children: t2("debrid.rememberDetail") })
            ] })
          ]
        })
      ] }) })
    });
  }

export { DebridChoiceDialog };

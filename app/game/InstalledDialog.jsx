import '../assets/Inter-Regular.ttf';
import { jsx, jsxs } from 'react/jsx-runtime';
import { useEffect } from 'react';
import { useT } from '../i18n/index.js';
import { versionLabel } from '../state/installed-games.js';
import { useNavActions } from '../state/nav.jsx';
import { Button2 } from '../ui/Button.jsx';
import { Cover } from '../ui/Cover.jsx';
import { colors } from '../ui/colors.js';
import { FocusScope, Text, View } from '@ps5-react/core';

  var WIDTH = 1040;
  var PADDING = 56;
  var COVER = 84;
  var TEXT = { fontFamily: "Inter-Regular", color: colors.fg };
  var SCRIM = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000d9" };
  var CARD = { width: WIDTH, gap: 30, borderRadius: 24, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: PADDING, paddingTop: 44, paddingBottom: 40 };

  function InstalledDialog({ game, installed, releaseHasVersion, submit, onClose }) {
    const t2 = useT();
    const { focusLater } = useNavActions();
    useEffect(() => {
      focusLater("installed:cancel");
    }, []);
    const proceed = () => {
      onClose();
      submit();
    };
    const cancel = () => {
      onClose();
      return true;
    };
    const version = versionLabel(installed?.version);
    const title = version ? t2("installed.title", { version }) : t2("installed.titleNoVersion");
    const body = releaseHasVersion ? t2("installed.confirm.installedUnknown") : t2("installed.confirm.releaseUnknown");
    const heading = jsxs(View, { style: { flexDirection: "row", alignItems: "center", gap: 24 }, children: [
      jsx(Cover, { game, label: false, style: { width: COVER, height: COVER, borderRadius: 12, overflow: "hidden" } }),
      jsxs(View, { style: { flex: 1, gap: 4 }, children: [
        jsx(Text, { style: { ...TEXT, fontSize: 40, fontWeight: 600, letterSpacing: -1, lineHeight: 48, numberOfLines: 1, ellipsizeMode: "tail" }, children: title }),
        jsx(Text, { style: { ...TEXT, fontSize: 21, color: colors.muted, numberOfLines: 1, ellipsizeMode: "tail" }, children: game.title })
      ] })
    ] });
    const actions = jsxs(View, { style: { flexDirection: "row", alignItems: "center", gap: 18, borderTopWidth: 2, borderColor: colors.line, paddingTop: 26 }, children: [
      jsx(Button2, { variant: "primary", size: "lg", icon: "download", label: t2("installed.confirm.download"), halo: false, focusKey: "installed:download", onPress: proceed }),
      jsx(Button2, { variant: "secondary", size: "lg", label: t2("installed.confirm.cancel"), focusKey: "installed:cancel", onPress: cancel })
    ] });
    return jsx(FocusScope, { trap: true, autoFocus: true, onBack: cancel, onAction: () => true, children: jsx(View, { style: SCRIM, children: jsxs(View, { style: CARD, children: [
      heading,
      jsx(Text, { style: { ...TEXT, width: WIDTH - 2 * PADDING, fontSize: 22, color: colors.muted, lineHeight: 31 }, children: body }),
      actions
    ] }) }) });
  }

export { InstalledDialog };

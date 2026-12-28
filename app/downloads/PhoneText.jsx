// Beside the keyboard: the QR code that connects a phone to it, and under it the address and the
// code for whoever is at a computer. The field and the browser's box then hold the same text; the
// player still confirms it here.

import '../assets/Inter-Regular.ttf';
import '../assets/JetBrainsMono-Regular.ttf';
import { jsx, jsxs } from 'react/jsx-runtime';
import { memo, useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/index.js';
import { cancellation } from '../state/download-sources.js';
import { KEYBOARD_PAGE, createPhoneText } from '../state/phone-text.js';
import { QRCode } from '../ui/QRCode.jsx';
import { colors } from '../ui/colors.js';
import { Http, Text, View } from '@ps5-react/core';

  var WIDTH = 340;
  var QR_SIZE = 300;
  var TEXT = { width: WIDTH, fontFamily: "Inter-Regular", color: colors.fg, textAlign: "center" };
  // One for the whole app: the next keyboard keeps the code, and the phone connected with it.
  var shared = null;
  var fieldId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

  // `masked`: a password or a key, whose content never leaves the console.
  function usePhoneText({ title, value, masked, onText }) {
    const [code, setCode] = (0, useState)(null);
    const [status, setStatus] = (0, useState)("starting");
    const link = (0, useRef)(null);
    (0, useEffect)(() => {
      const cancel = cancellation();
      shared ?? (shared = createPhoneText({ http: Http }));
      const attached = shared.attach({
        field: { id: fieldId(), title: String(title || ""), masked },
        value,
        signal: cancel.signal,
        onCode: setCode,
        onConnected: (connected) => setStatus(connected ? "connected" : "waiting"),
        onText,
        onError: () => {
          setCode(null);
          setStatus("failed");
        }
      });
      link.current = attached;
      return () => {
        link.current = null;
        void attached.close();
        cancel.cancel();
      };
    }, [title, masked, onText]);
    (0, useEffect)(() => {
      link.current?.update(value);
    }, [value]);
    return { code, status };
  }

  // memo: the dialog renders again on every key, and the code is a few hundred Views.
  var PhoneText = (0, memo)(function PhoneText2({ code, status }) {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsxs)(View, { style: { width: WIDTH, gap: 18, alignItems: "center" }, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 24, fontWeight: 600, lineHeight: 34 }, children: t2("urlDialog.phoneTitle") }),
      code
        ? /* @__PURE__ */ (0, jsx)(QRCode, { text: code.url, size: QR_SIZE })
        : /* @__PURE__ */ (0, jsx)(View, { style: { width: QR_SIZE, height: QR_SIZE, borderRadius: 18, alignItems: "center", justifyContent: "center", padding: 24, backgroundColor: colors.surface2 }, children: /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, width: QR_SIZE - 48, fontSize: 21, lineHeight: 30, color: colors.muted }, children: t2(status === "failed" ? "urlDialog.phoneFailed" : "urlDialog.phoneStarting") }) }),
      code ? /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 21, lineHeight: 30, color: colors.muted }, children: t2("urlDialog.phoneManual", { page: KEYBOARD_PAGE }) }) : null,
      code ? /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontFamily: "JetBrainsMono-Regular", fontSize: 44, lineHeight: 56, fontWeight: 600, letterSpacing: 3 }, children: `${code.code.slice(0, 4)} ${code.code.slice(4)}` }) : null,
      status === "connected" ? /* @__PURE__ */ (0, jsx)(Text, { style: { ...TEXT, fontSize: 21, lineHeight: 30, color: colors.ok }, children: t2("urlDialog.phoneConnected") }) : null
    ] });
  });

export { PhoneText, usePhoneText };

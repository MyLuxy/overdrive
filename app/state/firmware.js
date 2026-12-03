import { DeviceInfo } from '@ps5-react/core';

  // Version strings read like "13.200.001": major and two minor digits.
  // What the title is told can be raised by the jailbreak (a console showing 13.20 in System Software
  // reported 13.59), so the version only warns and explains a refusal; it never hides a source.
  var PKG_FORMATS = /* @__PURE__ */ new Set(["pkg", "fpkg"]);
  function firmwareVersion() {
    let text;
    try {
      text = DeviceInfo.get().firmware;
    } catch {
      return null;
    }
    const match = /(\d+)\.(\d{2})/.exec(text || "");
    return match ? [Number(match[1]), Number(match[2])] : null;
  }
  // The console's firmware for display ("13.20"), or null where it can't be read.
  function consoleFirmware() {
    const version = firmwareVersion();
    return version ? { major: version[0], text: `${version[0]}.${String(version[1]).padStart(2, "0")}` } : null;
  }
  // Some package sources have unknown/archive formats but explicitly name PKG
  // in their label or filename. FFPKG remains a distinct ShadowMount image.
  var isPackage = (release) => {
    const format = String(release.format || "").toLowerCase();
    if (PKG_FORMATS.has(format)) return true;
    return ["binary", "archive-set", "7z", "rar", "zip"].includes(format) &&
      (/\bf?pkg\b/i.test(release.label || "") || /\.f?pkg$/i.test(release.filename || ""));
  };
  // The title ID distinguishes PS5 packages from PS4 packages.
  var isPs5Title = (titleId) => /^PPSA/i.test(titleId || "");
  var isPs5Package = (release) => isPackage(release) && isPs5Title(release.titleId || release.filename);

export { consoleFirmware, isPackage, isPs5Package, isPs5Title };

import { useEffect, useState } from 'react';
import { loadList, saveList } from './saved.js';

  var SETTINGS = "settings.json";

  /**
   * An answer remembered in settings.json under `key`: one of `modes`, the first being the default,
   * which is not written. The app and the background service share the file, so what the other one
   * wrote since the last look counts too.
   */
  function savedChoice(key, modes) {
    const stored = () => {
      const saved = loadList(SETTINGS, "settings")[key];
      return modes.includes(saved) ? saved : modes[0];
    };
    const listeners = /* @__PURE__ */ new Set();
    let onDisk = stored();
    let mode = onDisk;
    const get = () => {
      const now = stored();
      if (now !== onDisk) mode = onDisk = now;
      return mode;
    };
    const set = (next) => {
      if (!modes.includes(next) || next === get()) return;
      mode = next;
      const { [key]: _old, ...settings } = loadList(SETTINGS, "settings");
      saveList(SETTINGS, "settings", next === modes[0] ? settings : { ...settings, [key]: next });
      onDisk = stored();
      for (const listener of listeners) listener(next);
    };
    const use = () => {
      const [value, setValue] = (0, useState)(get);
      (0, useEffect)(() => {
        listeners.add(setValue);
        setValue(mode);
        return () => {
          listeners.delete(setValue);
        };
      }, []);
      return value;
    };
    return { get, set, use };
  }

export { savedChoice };

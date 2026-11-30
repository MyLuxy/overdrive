// ../pub-game-store/native/state/saved.js
// reconstructed from the esbuild bundle in eboot.bin

import { useEffect, useState } from 'react';
import { SAVED_FILES, isRecord, isStringList, readJSON } from './read-json.js';
import { FileSystem } from '@ps5-react/core';
import { stateDir } from './state-dir.js';

  // The console empties the title's /download0 sandbox when the app closes, so the lists live
  // on its disk instead (state-dir.js); a file an older build left in the sandbox is still read
  // until the next save writes it where it belongs.
  var dir = stateDir();
  var legacyDir = `${FileSystem.dataDir}/overdrive`;
  function loadList(name, what) {
    const valid = SAVED_FILES[name] ?? isStringList;
    const saved = `${dir}/${name}`;
    const legacy = `${legacyDir}/${name}`;
    const path = legacyDir !== dir && !FileSystem.exists(saved) && FileSystem.exists(legacy) ? legacy : saved;
    return readJSON(
      FileSystem,
      path,
      valid === isRecord ? {} : [],
      valid,
      (message) => console.log(`overdrive: ${what}: ${message}`)
    );
  }
  var SYNCED = /* @__PURE__ */ new Set(["settings.json", "wishlist.json"]);
  function saveList(name, what, list) {
    try {
      FileSystem.mkdir(dir, { recursive: true });
      FileSystem.writeFile(`${dir}/${name}.tmp`, JSON.stringify(list), { sync: SYNCED.has(name) });
      FileSystem.rename(`${dir}/${name}.tmp`, `${dir}/${name}`);
    } catch (error2) {
      console.log(`overdrive: ${what} not saved: ${error2.message}`);
    }
  }
  function savedList(name, what) {
    let list = loadList(name, what);
    const listeners4 = /* @__PURE__ */ new Set();
    return {
      get: () => list,
      set: (next) => {
        list = next;
        saveList(name, what, list);
        for (const listener of listeners4) listener(list);
      },
      useList: () => {
        const [value, setValue] = (0, useState)(list);
        (0, useEffect)(() => {
          listeners4.add(setValue);
          setValue(list);
          return () => {
            listeners4.delete(setValue);
          };
        }, []);
        return value;
      }
    };
  }

export { loadList, saveList, savedList };

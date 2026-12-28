// ../pub-game-store/native/index.jsx
// reconstructed from the esbuild bundle in eboot.bin

import { jsx } from 'react/jsx-runtime';
import { useEffect, useRef, useState } from 'react';
import { AppRegistry, FileSystem, View } from '@ps5-react/core';
import { fetchUpdate } from './state/catalog-update.js';
import { Splash } from './ui/Splash.jsx';
import { VERSION } from './version.js';
import { BUILD } from './build.js';

  // How long a start may wait for the catalog's update. The intro lasts about 2.5 s by itself, so a
  // normal connection costs nothing; past this the store opens with the catalog it has.
  var UPDATE_WAIT_MS = 3e3;
  // The intro reports itself; this only covers an animation callback that never arrives, where a black
  // screen forever is worse than a store without the needle.
  var INTRO_MAX_MS = 5e3;
  var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // The intro owns the screen until it ends: the store is mounted by its `onDone`, so no page, cover or
  // catalog work happens underneath the needle. The store's own file is read while the logo stands
  // still, after the update: nothing here may import state/catalog.js, or the lists would be made first.
  function Boot() {
    const [Store, setStore] = (0, useState)(null);
    const [booted, setBooted] = (0, useState)(false);
    const updated = (0, useRef)(null);
    const opening = (0, useRef)(null);
    const open = () => {
      opening.current ??= Promise.resolve(updated.current).then(() => import('./Store.jsx'))
        .then((loaded) => setStore(() => loaded.Store))
        .catch((error) => console.log(`[overdrive] the store did not open: ${error?.stack || error}`));
      return opening.current;
    };
    (0, useEffect)(() => {
      updated.current = Promise.race([fetchUpdate(), wait(UPDATE_WAIT_MS)]);
      const id = setTimeout(() => void open().then(() => setBooted(true)), INTRO_MAX_MS);
      return () => clearTimeout(id);
    }, []);
    return /* @__PURE__ */ (0, jsx)(View, { style: { width: 1920, height: 1080, backgroundColor: "#000000" }, children: booted && Store
      ? /* @__PURE__ */ (0, jsx)(Store, {})
      : /* @__PURE__ */ (0, jsx)(Splash, { ready: Store !== null, onSettled: open, onDone: () => setBooted(true) }) });
  }
  // Which build wrote this session of app.log: a draft rebuilt with the same version is otherwise
  // indistinguishable from the one before it.
  console.log(`[overdrive] version ${VERSION} build ${BUILD.commit}${BUILD.built ? ` ${BUILD.built}` : ""}`);
  // The same files at another cluster size make an image of another size, so what app.log says about
  // the image is how a console test tells two drafts of one version apart. The free space is the
  // image's own slack, and the app reads its catalog files from this volume.
  try {
    const image = FileSystem.diskUsage(FileSystem.appDir);
    console.log(`[overdrive] image ${FileSystem.appDir}: ${(image.total / 1048576).toFixed(0)} MiB total, ` +
      `${((image.total - image.free) / 1048576).toFixed(0)} MiB in use, ${(image.free / 1048576).toFixed(0)} MiB free`);
  } catch (error) {
    console.log(`[overdrive] image ${FileSystem.appDir}: usage not read: ${error.message}`);
  }
  AppRegistry.registerComponent("overdrive", () => () => /* @__PURE__ */ (0, jsx)(Boot, {}));

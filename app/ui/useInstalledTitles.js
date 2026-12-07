import { useEffect, useState } from 'react';
import { downloadQueue } from '../state/downloads.js';
import { installedAppsOn, installedTitles, watchInstalls } from '../state/installed-games.js';
import { FileSystem, Platform } from '@ps5-react/core';

const installedApps = installedAppsOn(Platform.OS, FileSystem);

/** The installed title IDs, drawn again when the queue reports a new install so the badge shows without waiting. */
export function useInstalledTitles() {
  const [, redraw] = useState(0);
  useEffect(() => {
    try {
      return watchInstalls(downloadQueue(), () => redraw((count) => count + 1));
    } catch {
      return void 0;
    }
  }, []);
  return installedTitles(installedApps);
}

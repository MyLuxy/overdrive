// The files already in the player's own TorBox account (issue #191): torrents, usenet and web
// downloads, whoever added them. TorBox's link to a file must be opened within three hours and names
// the account, so the queue never holds one: it holds this address, which says only which file it is,
// and the link is asked for when the download starts, or again once it has expired (catalog-debrid.js).

import { formatOf } from './link-download.js';

  var PREFIX = "https://api.torbox.app/v1/api/";
  // How TorBox calls each kind: its path, and the id its requestdl takes.
  var CLOUD = {
    torrent: { path: "torrents", id: "torrent_id" },
    usenet: { path: "usenet", id: "usenet_id" },
    web: { path: "webdl", id: "web_id" }
  };

  function cloudURL({ kind, id }, file) {
    return `${PREFIX}${CLOUD[kind].path}/requestdl?${CLOUD[kind].id}=${id}&file_id=${file.id}`;
  }

  /** The file such an address names, or null for any other link. */
  function cloudFile(value) {
    const match = /^https:\/\/api\.torbox\.app\/v1\/api\/(torrents|usenet|webdl)\/requestdl\?(torrent_id|usenet_id|web_id)=(\d+)&file_id=(\d+)$/.exec(String(value ?? ""));
    const kind = match && Object.keys(CLOUD).find((name) => CLOUD[name].path === match[1] && CLOUD[name].id === match[2]);
    return kind ? { kind, id: Number(match[3]), fileId: Number(match[4]) } : null;
  }

  // The files worth showing of one item: its games and archives when it has any, without the notes
  // and checksums beside them; whatever there is otherwise.
  function shownFiles(files) {
    const known = files.filter((file) => formatOf(file.name) !== "binary");
    return known.length ? known : files;
  }

  var isVolume = (name) => /\.(?:part\d+\.rar|r\d{2,3}|z\d{2}|\d{3})$/i.test(String(name));
  /** Whether the files are the volumes of one archive, which the queue downloads but never joins. */
  var isSplit = (files) => files.filter((file) => isVolume(file.name)).length > 1;

export { CLOUD, cloudFile, cloudURL, isSplit, shownFiles };

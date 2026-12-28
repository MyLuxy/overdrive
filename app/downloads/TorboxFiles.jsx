// The files already in the player's TorBox account (issue #191), opened from the TorBox card: pick
// one and it joins the queue on the drive shown above the list. An item with several files asks which.
// Read only: nothing in the account is changed from here.

import '../assets/Inter-Regular.ttf';
import { useEffect, useRef, useState } from 'react';
import { Http, Text, View } from '@ps5-react/core';
import { useT } from '../i18n/index.js';
import { useNavActions } from '../state/nav.jsx';
import { cancellation } from '../state/download-sources.js';
import { services } from '../state/download-services.js';
import { downloadRoot, setDownloadRoot } from '../state/download-root.js';
import { downloadQueue, driveName, freeBytes, storageRoots } from '../state/downloads.js';
import { addLink } from '../state/link-download.js';
import { formatBytes } from '../state/size.js';
import { createTorbox } from '../state/torbox.js';
import { cloudURL, isSplit, shownFiles } from '../state/torbox-cloud.js';
import { Button2 } from '../ui/Button.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { SideSheet } from '../ui/SideSheet.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { colors } from '../ui/colors.js';

  var FONT = { fontFamily: 'Inter-Regular' };
  // Rows drawn at once: the newest ones, for an account with hundreds of them.
  var SHOWN = 100;

  function Row({ focusKey, icon, title, detail, onPress }) {
    return <View focusKey={focusKey} onPress={onPress} style={(state) => [{ position: 'relative', flexDirection: 'row', alignItems: 'center', gap: 18, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 16 }, state.focused ? { backgroundColor: colors.surface2 } : null]}>
      <FocusRing />
      <Icon name={icon} size={20} color={colors.muted} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ ...FONT, fontSize: 22, fontWeight: 600, color: colors.fg, numberOfLines: 2, ellipsizeMode: 'tail', lineHeight: 30 }}>{title}</Text>
        {detail ? <Text style={{ ...FONT, fontSize: 20, color: colors.muted, lineHeight: 28 }}>{detail}</Text> : null}
      </View>
    </View>;
  }

  function firstDrive(roots) {
    return Math.max(0, roots.indexOf(downloadRoot()));
  }

  function TorboxFiles({ onAdded, onClose }) {
    const t = useT();
    const { focusLater } = useNavActions();
    const [roots] = useState(() => storageRoots());
    const [drive, setDrive] = useState(() => firstDrive(roots));
    const [items, setItems] = useState(null);
    // The item whose files are on screen, once they were read: { item, files }.
    const [opened, setOpened] = useState(null);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');
    const pending = useRef(null);

    // One question to TorBox at a time; closing the sheet, or going back, drops the one in flight.
    const ask = async (question, answer) => {
      pending.current?.cancel();
      const cancel = pending.current = cancellation();
      setBusy(true);
      setError('');
      try {
        const result = await question(createTorbox({ http: Http, key: services().torbox }), cancel.signal);
        if (pending.current === cancel) answer(result);
      } catch (failure) {
        if (pending.current === cancel) {
          setError(failure.message);
          // The row beside the message, once there is a list to go back to.
          focusLater(items ? 'torbox:drive' : 'torbox:retry');
        }
      } finally {
        if (pending.current === cancel) setBusy(false);
      }
    };
    const load = () => ask((client, signal) => client.cloud({ signal }), (found) => {
      setItems(found);
      focusLater(found.length ? `torbox:item:${found[0].kind}:${found[0].id}` : 'torbox:close');
    });
    useEffect(() => {
      focusLater('torbox:close');
      void load();
      return () => {
        pending.current?.cancel();
        pending.current = null;
      };
    }, []);

    const add = (item, file) => {
      try {
        // Downloaded by Overdrive, never handed to the PS5's Downloads: the link would expire there.
        const id = addLink(downloadQueue(), { url: cloudURL(item, file), filename: file.name, sizeBytes: file.sizeBytes, title: file.name, root: roots[drive] ?? '/data' }, { streamMode: 'here' });
        onAdded(id);
      } catch (failure) {
        setError(failure.message);
        focusLater('torbox:drive');
      }
    };
    const open = (item) => ask((client, signal) => client.cloudFiles(item, { signal }), (all) => {
      const files = shownFiles(all);
      if (files.length === 1) return add(item, files[0]);
      setOpened({ item, files });
      focusLater(files.length ? `torbox:file:${files[0].id}` : 'torbox:close');
    });
    const back = () => {
      // Out of an item, or out of the wait for its files, to the list; out of the list, to the page.
      if (items && (opened || busy)) {
        const item = opened?.item ?? items[0];
        pending.current?.cancel();
        pending.current = null;
        setOpened(null);
        setBusy(false);
        setError('');
        focusLater(item ? `torbox:item:${item.kind}:${item.id}` : 'torbox:close');
        return;
      }
      onClose();
    };

    const rows = opened ? opened.files : items;
    const free = roots.length ? freeBytes(roots[drive]) : null;
    const ready = !busy && rows;
    return <SideSheet title={t('add.cloud')} subtitle={opened ? opened.item.name : t('add.torboxName')} onClose={back}>
      <View style={{ gap: 6, padding: 9, paddingBottom: 48 }}>
        {ready && rows.length ? <Row focusKey="torbox:drive" icon="hardDrive"
          title={t('download.saveTo', { drive: driveName(roots[drive] ?? '/data') })}
          detail={free === null ? '' : t('download.free', { size: formatBytes(free) })}
          onPress={() => {
            if (roots.length < 2) return;
            const next = (drive + 1) % roots.length;
            setDownloadRoot(roots[next]);
            setDrive(next);
          }} /> : null}
        {error ? <View style={{ gap: 18, paddingHorizontal: 18, paddingVertical: 12 }}>
          <Text style={{ ...FONT, fontSize: 21, color: colors.warn, lineHeight: 30 }}>{error}</Text>
          {!items ? <View style={{ flexDirection: 'row' }}><Button2 label={t('add.phone.retry')} focusKey="torbox:retry" onPress={load} /></View> : null}
        </View> : null}
        {busy ? <View style={{ alignItems: 'center', paddingVertical: 60 }}><Spinner /></View> : null}
        {ready && !rows.length ? <Text style={{ ...FONT, paddingHorizontal: 18, paddingVertical: 12, fontSize: 21, color: colors.muted, lineHeight: 30 }}>{t('add.cloudEmpty')}</Text> : null}
        {ready && opened && isSplit(rows) ? <Text style={{ ...FONT, paddingHorizontal: 18, paddingVertical: 12, fontSize: 20, color: colors.muted, lineHeight: 28 }}>{t('add.cloudSplit')}</Text> : null}
        {ready ? rows.slice(0, SHOWN).map((row) => <Row
          key={opened ? row.id : `${row.kind}:${row.id}`}
          focusKey={opened ? `torbox:file:${row.id}` : `torbox:item:${row.kind}:${row.id}`}
          icon={opened ? 'download' : 'package'}
          title={row.name}
          detail={row.sizeBytes ? formatBytes(row.sizeBytes) : ''}
          onPress={() => opened ? add(opened.item, row) : void open(row)} />) : null}
        {busy || !rows?.length ? <View style={{ flexDirection: 'row', paddingHorizontal: 18, paddingTop: 12 }}><Button2 label={t('add.close')} variant="outline" focusKey="torbox:close" onPress={back} /></View> : null}
      </View>
    </SideSheet>;
  }

export { TorboxFiles };

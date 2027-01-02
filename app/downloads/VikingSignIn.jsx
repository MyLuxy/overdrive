// VikingFile's sign-in page, full screen in the browser inside Overdrive (issue #224). Selecting its text
// field opens Overdrive's keyboard; state/viking-sign-in.js says when the player is signed in.

import { useEffect, useRef, useState } from 'react';
import { WebBrowser } from '@ps5-react/core';
import { useT } from '../i18n/index.js';
import { barText, pageHost } from '../state/browser-popups.js';
import { VIKING_LOGIN, vikingAccount } from '../state/viking-account.js';
import { openVikingSignIn } from '../state/viking-sign-in.js';
import { PageFrame, usePagePointer } from './PageFrame.jsx';
import { URLDialog } from './URLDialog.jsx';

  /** `onClose` gets the key of what went wrong, or nothing. */
  function VikingSignIn({ onClose }) {
    const t = useT();
    const [image, setImage] = useState('');
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [working, setWorking] = useState(false);
    const [host, setHost] = useState(() => pageHost(VIKING_LOGIN));
    // The content of the field being written, null while none is.
    const [field, setField] = useState(null);
    const writing = useRef(false);
    // The hash of the last sign-in is filled in by itself.
    const [known] = useState(() => vikingAccount.snapshot().hash !== "");
    const page = useRef(null);
    const write = (value) => {
      writing.current = value !== null;
      setField(value);
    };

    useEffect(() => {
      const draw = (event) => {
        if (event.type === 'frame') return setImage(event.image);
        if (event.type === 'loading') {
          setLoading(true);
          return setFailed(false);
        }
        if (event.type === 'loaded') return setLoading(false);
        if (event.type === 'working' || event.type === 'idle') return setWorking(event.type === 'working');
        if (event.type === 'failed') {
          setLoading(false);
          return setFailed(true);
        }
        if (event.type === 'page' && event.links.length) setHost(pageHost(event.links[0]));
      };
      try {
        page.current = openVikingSignIn({
          browser: WebBrowser, account: vikingAccount, onEvent: draw,
          onField: (value) => {
            if (!writing.current) write(value);
          },
          onDone: () => {
            onClose();
            void vikingAccount.check();
          },
          onFailed: () => onClose('add.vikingFailed'),
        });
      } catch (error) {
        console.log(`[viking] sign-in page not opened: ${error.message}`);
        onClose('add.vikingFailed');
      }
      return () => {
        page.current?.close();
        page.current = null;
      };
    }, []);

    const pointer = usePagePointer(page, { covered: () => writing.current, clicked: () => page.current?.clicked() });
    const bar = barText({ failed, working });
    return <PageFrame title={t('add.viking')} bar={bar === 'browser.help' ? known ? 'add.vikingHelpAgain' : 'add.vikingHelp' : bar} image={image} loading={loading} host={host}
      pointer={pointer} onClose={() => onClose()}>
      {field === null ? null : <URLDialog title={t('add.vikingHash')} detail={t('add.vikingHashBody')} initial={field} sensitive
        submit={(value) => page.current?.type(value.trim())} onClose={() => write(null)} />}
    </PageFrame>;
  }

export { VikingSignIn };

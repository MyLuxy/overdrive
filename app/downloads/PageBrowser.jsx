// The browser inside Overdrive: a source's check opened as a page the console's WebKit draws and the
// controller drives (WebBrowser), in the app's own frame. The person passes the check; the file's
// address goes to the queue, which checks it as it does one captured from the PS5's browser. Windows the
// page wants to open are ads nearly every time: browser-popups.js says which are worth a question.

import '../assets/Inter-Regular.ttf';
import { useEffect, useRef, useState } from 'react';
import { FocusScope, Notifications, Text, View, WebBrowser } from '@ps5-react/core';
import { useT } from '../i18n/index.js';
import { captureAnchor } from '../state/browser-links.js';
import { barText, holdsWindows, needsWebAssembly, pageHost, popupAction, stayOn } from '../state/browser-popups.js';
import { downloadQueue } from '../state/downloads.js';
import { PageFrame, usePagePointer } from './PageFrame.jsx';
import { Button2 } from '../ui/Button.jsx';
import { colors } from '../ui/colors.js';

  var FONT = { fontFamily: 'Inter-Regular' };
  var FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
  var ASK_HINTS = [{ button: 'cross', label: 'hints.select' }, { button: 'circle', label: 'hints.close' }];

  function Question({ host, onOpen, onStay }) {
    const t = useT();
    return <FocusScope trap autoFocus onAction={() => true} onBack={() => {
      onStay();
      return true;
    }}>
      <View style={{ ...FILL, zIndex: 60, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000000cc' }}>
        <View style={{ width: 900, gap: 24, borderRadius: 18, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface, padding: 42 }}>
          <Text style={{ ...FONT, fontSize: 32, color: colors.fg, lineHeight: 42 }}>{t('browser.popup.title')}</Text>
          <Text style={{ ...FONT, fontSize: 24, color: colors.muted, lineHeight: 36, numberOfLines: 2, ellipsizeMode: 'tail' }}>{t('browser.popup.detail', { host })}</Text>
          <View style={{ flexDirection: 'row', gap: 18 }}>
            <Button2 label={t('browser.popup.stay')} variant="primary" halo={false} onPress={onStay} />
            <Button2 label={t('browser.popup.open')} variant="outline" onPress={onOpen} />
          </View>
        </View>
      </View>
    </FocusScope>;
  }

  function PageBrowser({ job, onClose }) {
    const t = useT();
    const [image, setImage] = useState('');
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    // The page's check is computing, which slows the whole console down.
    const [working, setWorking] = useState(false);
    const [host, setHost] = useState(() => pageHost(job.browserUrl));
    const [blocked, setBlocked] = useState(0);
    const [asking, setAsking] = useState('');
    const page = useRef(null);
    const current = useRef(job.browserUrl);
    const question = useRef('');
    // A dialog on top has the controller; the press that answers it is not a click in the page either.
    const covered = useRef(false);
    covered.current = Boolean(asking) || job.captureState === 'confirm';
    const ask = (url) => {
      question.current = url;
      setAsking(url);
    };

    useEffect(() => {
      const queue = downloadQueue();
      const offer = (links) => {
        if (links.length) queue.browserCaptured(job.id, { links });
      };
      // The PS5's browser takes over whenever this one can't show the page.
      const fallBack = async (reason) => {
        console.log(`[browser] built-in browser: ${reason}; using the PS5's`);
        page.current?.close();
        page.current = null;
        Notifications.show('Overdrive', t('browser.fallback'));
        try {
          await queue.cancelBrowserCapture(job.id);
          await queue.openBrowser(job.id);
        } catch (error) {
          console.log(`[browser] the PS5's browser did not open: ${error.message}`);
        }
      };
      const anchor = captureAnchor(job.titleId);
      const seen = (event) => {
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
        if (event.type === 'page') {
          if (!event.links.length) return;
          current.current = event.links[0];
          setHost(pageHost(event.links[0]));
          return offer(event.links);
        }
        if (event.type === 'download') return offer([...event.links, event.url]);
        if (event.type === 'crashed') return void fallBack(event.error || 'its process ended');
        if (event.type === 'popup') {
          const action = popupAction(event.url, current.current, anchor);
          if (action === 'capture') return offer([event.url]);
          // One question at a time: a page that asks again meanwhile is not worth interrupting for.
          if (action === 'ask' && !question.current) return ask(event.url);
          setBlocked((count) => count + 1);
        }
      };
      try {
        page.current = WebBrowser.open(job.browserUrl, seen, {
          stayOn: stayOn(job.browserUrl), holdWindows: holdsWindows(job.browserUrl), webAssembly: needsWebAssembly(job.browserUrl),
        });
      } catch (error) {
        void fallBack(error.message);
      }
      return () => {
        page.current?.close();
        page.current = null;
      };
    }, []);

    const pointer = usePagePointer(page, { covered: () => covered.current || question.current });
    const bar = barText({ checking: job.captureState === 'validating', failed, working });
    return <PageFrame title={job.title} bar={bar} image={image} loading={loading} host={host} blocked={blocked} pointer={pointer}
      hints={asking ? ASK_HINTS : undefined} onClose={onClose}>
      {asking && job.captureState !== 'confirm' ? <Question host={pageHost(asking)} onStay={() => ask('')} onOpen={() => {
        page.current?.navigate(asking);
        ask('');
      }} /> : null}
    </PageFrame>;
  }

export { PageBrowser };

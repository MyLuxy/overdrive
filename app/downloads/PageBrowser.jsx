// The browser inside Overdrive: a source's check opened as a page the console's WebKit draws and the
// controller drives (WebBrowser), in the app's own frame. The person passes the check; the file's
// address goes to the queue, which checks it as it does one captured from the PS5's browser. Windows the
// page wants to open are ads nearly every time: browser-popups.js says which are worth a question.

import '../assets/Inter-Regular.ttf';
import { memo, useEffect, useRef, useState } from 'react';
import { Controller, FocusScope, Image, Notifications, Path, Svg, Text, View, WebBrowser } from '@ps5-react/core';
import { useT } from '../i18n/index.js';
import { captureAnchor } from '../state/browser-links.js';
import { holdsWindows, pageHost, popupAction, stayOn } from '../state/browser-popups.js';
import { downloadQueue } from '../state/downloads.js';
import { useImmersive } from '../state/nav.jsx';
import { Button2 } from '../ui/Button.jsx';
import { ButtonHints } from '../ui/ButtonHints.jsx';
import { Icon } from '../ui/Icon.jsx';
import { ShimmerText } from '../ui/ShimmerText.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { colors } from '../ui/colors.js';

  var FONT = { fontFamily: 'Inter-Regular' };
  var FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
  // The page is 1280x720 and shown at 1600x900 between the bar and the button hints.
  var PAGE = { left: 160, top: 100, width: 1600, height: 900 };
  var SPEED = 900;
  var SCROLL = 1300;
  var STEP = 240;
  // A frame that took longer than this slows the pointer for a moment instead of making it jump.
  var LONGEST = 34;
  // How often the page hears where the pointer is: each time it may repaint what is under it.
  var TELL = 33;
  var HINTS = [
    { button: 'ls', label: 'hints.pointer' },
    { button: 'cross', label: 'hints.select' },
    { button: 'rs', label: 'hints.scroll' },
    { button: 'l1', label: 'hints.previousPage' },
    { button: 'triangle', label: 'hints.reload' },
    { button: 'circle', label: 'hints.close' }
  ];
  var ASK_HINTS = [{ button: 'cross', label: 'hints.select' }, { button: 'circle', label: 'hints.close' }];
  // Slow near the centre for a checkbox, quick at the edge for the other side of the page.
  var curve = (value) => value * Math.abs(value);

  // The pointer moves every frame: on its own, so the page's frame around it is not rendered again.
  var Pointer = memo(function Pointer({ control }) {
    const [at, setAt] = useState({ x: 640, y: 360, down: false });
    control.current = setAt;
    const scale = PAGE.width / 1280;
    return <View style={{ position: 'absolute', left: Math.round(at.x * scale) - 4, top: Math.round(at.y * scale) - 3, width: 40, height: 44, opacity: at.down ? 0.75 : 1 }}>
      <Svg width={40} height={44} viewBox="0 0 20 22">
        <Path d="M2 1.5v16l4.2-3.7 2.9 6.2 2.9-1.3-2.9-6.1h5.6Z" fill={colors.fg} stroke={colors.accentFg} strokeWidth={1.6} strokeLinejoin="round" />
      </Svg>
    </View>;
  });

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
    useImmersive(true);
    const [image, setImage] = useState('');
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [host, setHost] = useState(() => pageHost(job.browserUrl));
    const [blocked, setBlocked] = useState(0);
    const [asking, setAsking] = useState('');
    const page = useRef(null);
    const current = useRef(job.browserUrl);
    const question = useRef('');
    // A dialog on top has the controller; the press that answers it is not a click in the page either.
    const covered = useRef(false);
    covered.current = Boolean(asking) || job.captureState === 'confirm';
    const pointer = useRef(null);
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
        page.current = WebBrowser.open(job.browserUrl, seen, { stayOn: stayOn(job.browserUrl), holdWindows: holdsWindows(job.browserUrl) });
      } catch (error) {
        void fallBack(error.message);
      }
      return () => {
        page.current?.close();
        page.current = null;
      };
    }, []);

    useEffect(() => {
      const at = { x: 640, y: 360, scroll: 0, down: false, told: true, since: TELL };
      let answered = false;
      const show = () => pointer.current?.({ x: at.x, y: at.y, down: at.down });
      const release = () => {
        if (!at.down) return;
        at.down = false;
        page.current?.press(false, at.x, at.y);
        show();
      };
      return Controller.subscribe((event) => {
        const open = page.current;
        if (covered.current || question.current) answered = true;
        // Over once the button that answered is up.
        else if (answered && event.type === 'frame' && !event.state.buttons.includes('cross')) answered = false;
        if (!open || answered) return release();
        if (event.type === 'press') {
          if (event.button === 'cross') {
            at.down = true;
            // The page may not have heard of the last step yet.
            if (!at.told) open.move(at.x, at.y);
            at.told = true;
            open.press(true, at.x, at.y);
            show();
          } else if (event.button === 'triangle') open.reload();
          else if (event.button === 'l1') open.back();
          else if (event.button === 'up' || event.button === 'down') open.scroll(at.x, at.y, 0, event.button === 'down' ? STEP : -STEP);
          return;
        }
        if (event.type === 'release') {
          if (event.button === 'cross') release();
          return;
        }
        if (event.type !== 'frame') return;
        const seconds = Math.min(event.elapsedMs, LONGEST) / 1e3;
        const x = Math.max(0, Math.min(open.width - 1, at.x + curve(event.state.leftX) * SPEED * seconds));
        const y = Math.max(0, Math.min(open.height - 1, at.y + curve(event.state.leftY) * SPEED * seconds));
        if (x !== at.x || y !== at.y) {
          at.x = x;
          at.y = y;
          at.told = false;
          show();
        }
        at.since += event.elapsedMs;
        if (!at.told && at.since >= TELL) {
          at.told = true;
          at.since = 0;
          open.move(at.x, at.y);
        }
        at.scroll += curve(event.state.rightY) * SCROLL * seconds;
        if (Math.abs(at.scroll) >= 4) {
          const step = Math.trunc(at.scroll);
          at.scroll -= step;
          open.scroll(at.x, at.y, 0, step);
        }
      }, { frames: true });
    }, []);

    const checking = job.captureState === 'validating';
    return <FocusScope trap autoFocus onAction={() => true} onBack={() => {
      onClose();
      return true;
    }}>
      <View focusable autoFocus onPress={() => {}} style={{ ...FILL, zIndex: 50, backgroundColor: colors.canvas }}>
        <View style={{ position: 'absolute', left: PAGE.left, top: 0, width: PAGE.width, height: PAGE.top, flexDirection: 'row', alignItems: 'center', gap: 24 }}>
          <View style={{ width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 }}>
            <Icon name="globe" size={26} color={colors.fg} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ ...FONT, fontSize: 24, fontWeight: 600, color: colors.fg, lineHeight: 32, numberOfLines: 1, ellipsizeMode: 'tail' }}>{job.title}</Text>
            {checking
              ? <ShimmerText textStyle={{ ...FONT, fontSize: 20, lineHeight: 28 }}>{t('capture.validating')}</ShimmerText>
              : <Text style={{ ...FONT, fontSize: 20, color: failed ? colors.warn : colors.muted, lineHeight: 28, numberOfLines: 1, ellipsizeMode: 'tail' }}>{t(failed ? 'browser.failed' : 'browser.help')}</Text>}
          </View>
          {blocked ? <Text style={{ ...FONT, fontSize: 20, color: colors.subtle, lineHeight: 28 }}>{t('browser.blocked', { count: blocked })}</Text> : null}
          <View style={{ height: 48, maxWidth: 420, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 9, paddingHorizontal: 18, backgroundColor: colors.surface }}>
            {loading ? <Spinner size={14} /> : <Icon name="link" size={14} color={colors.muted} />}
            <Text style={{ ...FONT, fontSize: 20, color: colors.fg, lineHeight: 28, writingDirection: 'ltr', numberOfLines: 1, ellipsizeMode: 'tail' }}>{host}</Text>
          </View>
        </View>
        <View style={{ position: 'absolute', ...PAGE, overflow: 'hidden', direction: 'ltr', backgroundColor: colors.surface }}>
          {image
            ? <Image imageName={image} layer resizeMode="stretch" style={{ position: 'absolute', left: 0, top: 0, width: PAGE.width, height: PAGE.height }} />
            : <View style={{ ...FILL, alignItems: 'center', justifyContent: 'center', gap: 24 }}>
              <Spinner size={32} />
              <Text style={{ ...FONT, fontSize: 24, color: colors.muted, lineHeight: 36 }}>{t('browser.loading')}</Text>
            </View>}
          {image ? <Pointer control={pointer} /> : null}
        </View>
        <View style={{ position: 'absolute', left: PAGE.left - 2, top: PAGE.top - 2, width: PAGE.width + 4, height: PAGE.height + 4, borderWidth: 2, borderColor: colors.line }} />
        <View style={{ position: 'absolute', left: PAGE.left - 48, right: 1920 - PAGE.left - PAGE.width - 48, bottom: 10 }}>
          <ButtonHints hints={asking ? ASK_HINTS : HINTS} />
        </View>
      </View>
      {asking && job.captureState !== 'confirm' ? <Question host={pageHost(asking)} onStay={() => ask('')} onOpen={() => {
        page.current?.navigate(asking);
        ask('');
      }} /> : null}
    </FocusScope>;
  }

export { PageBrowser };

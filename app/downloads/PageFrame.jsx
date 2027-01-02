// A page of the browser inside Overdrive as the player sees it: the bar above, the page with its pointer,
// the button hints below. PageBrowser.jsx shows a source's check in it, VikingSignIn.jsx an account's sign-in.

import '../assets/Inter-Regular.ttf';
import { memo, useEffect, useRef, useState } from 'react';
import { Controller, FocusScope, Image, Path, Svg, Text, View } from '@ps5-react/core';
import { useT } from '../i18n/index.js';
import { useImmersive } from '../state/nav.jsx';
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
  var PAGE_HINTS = [
    { button: 'ls', label: 'hints.pointer' },
    { button: 'cross', label: 'hints.select' },
    { button: 'rs', label: 'hints.scroll' },
    { button: 'l1', label: 'hints.previousPage' },
    { button: 'triangle', label: 'hints.reload' },
    { button: 'circle', label: 'hints.close' }
  ];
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

  /**
   * The controller drives `page.current` with a pointer, drawn through the returned ref. `covered()` says that a
   * window on top has the controller, `clicked()` hears each click the page was given; both read refs, since
   * the first ones given stay.
   */
  function usePagePointer(page, { covered, clicked = () => {} }) {
    const pointer = useRef(null);
    useEffect(() => {
      const at = { x: 640, y: 360, scroll: 0, down: false, told: true, since: TELL };
      let answered = false;
      const show = () => pointer.current?.({ x: at.x, y: at.y, down: at.down });
      const release = () => {
        if (!at.down) return;
        at.down = false;
        page.current?.press(false, at.x, at.y);
        clicked();
        show();
      };
      return Controller.subscribe((event) => {
        const open = page.current;
        if (covered()) answered = true;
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

    return pointer;
  }

  /** `bar` is the key of the one line under the title; `children` go above the page. */
  function PageFrame({ title, bar, image, loading, host, blocked = 0, pointer, hints = PAGE_HINTS, onClose, children }) {
    const t = useT();
    useImmersive(true);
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
            <Text style={{ ...FONT, fontSize: 24, fontWeight: 600, color: colors.fg, lineHeight: 32, numberOfLines: 1, ellipsizeMode: 'tail' }}>{title}</Text>
            {bar === 'capture.validating'
              ? <ShimmerText textStyle={{ ...FONT, fontSize: 20, lineHeight: 28 }}>{t(bar)}</ShimmerText>
              : <Text style={{ ...FONT, fontSize: 20, color: bar === 'browser.failed' ? colors.warn : bar === 'browser.working' ? colors.fg : colors.muted, lineHeight: 28, numberOfLines: 1, ellipsizeMode: 'tail' }}>{t(bar)}</Text>}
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
          <ButtonHints hints={hints} />
        </View>
      </View>
      {children}
    </FocusScope>;
  }

export { PageFrame, usePagePointer };

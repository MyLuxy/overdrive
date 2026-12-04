// Shared routing values keep the banner and adjacent rails in the same focus path.
export const LINK_BANNER_FOCUS = 'linkPromo:connect';
export const LINK_SETTINGS_SCREEN = Object.freeze({name:'settings',page:'remote'});
export function bannerFocusProps(previousPopular, nextAdded) {
  return {focusKey:LINK_BANNER_FOCUS,nextFocusUp:previousPopular,
    ...(nextAdded?{nextFocusDown:nextAdded}:{}),
    nextFocusLeft:LINK_BANNER_FOCUS,nextFocusRight:LINK_BANNER_FOCUS};
}

Built-in browser, TorBox and faster PKGs.
- New: browser checks open inside Overdrive
- New: download games through TorBox
- New: the game catalog updates by itself at launch
- Fixed: downloads resume where they stopped

After updating, restart your PS5 once.

## Browser

- **Built-in browser:** VikingFile and AkiraBox checks now open inside Overdrive, with ad windows blocked.
- **PS5 browser:** still there. Choose it in Settings > Downloads. Overdrive also uses it by itself when the built-in one can't start.
- **VikingFile:** links that were refused because of their server now work, and the page opens faster when Overdrive Link is on.

The built-in browser was tested on firmware 13.20. If Overdrive closes when a check opens, choose the PS5 browser in Settings > Downloads.

## Automatic catalog updates

- **Same launch:** new games and sources now appear as soon as you open Overdrive. Before, you had to open it twice.
- **Slow connection:** Overdrive opens anyway and tells you when the update is ready. Press R2 to reopen and see it.
- **No connection:** Overdrive opens with the catalog it has and tries again later.
- **More games:** 9 new games, new sources for others, and logos on 228 game pages.

## TorBox

- **Games through TorBox:** link your account and Overdrive asks before each supported download. There is no browser check, and PKGs can go to Overdrive or to the PS5 (#134).
- **Your files:** download what is already in your TorBox account (#191).
- **More reliable:** if the connection drops while a download is being added, Overdrive finds it again instead of failing.
- **Paid plan needed:** TorBox's free plan doesn't include file host links.
- **Real-Debrid and Premiumize were removed:** they don't support any of Overdrive's sources. TorBox does the same job (#227).

## PKG downloads on PS5

- **Faster:** background PKGs now use many connections, like downloads in Overdrive (#210).
- **More reliable:** fixed wrong data that could end up in a PKG, and large PKGs being cancelled after 30 seconds.
- **Overdrive or PS5:** the question now also appears for PKGs that skipped it, like many on AkiraBox.
- **Expired links:** Overdrive tells you when a link expires, and Reconnect gets a new one.

## Downloads

- **Resume:** pausing, closing the app or losing the connection no longer sends a download back to 0 (#212). It should also continue after an expired VikingFile link (#226).
- **Downloads list:** games no longer disappear and reappear while downloading (#207).
- **Connections:** choose between 64, 32, 16 and 8 (#180).
- **Turn off the PS5** when downloads finish (#184).
- **Linked services:** sign in to VikingFile (#224) and Archive.org from Settings. With VikingFile premium, downloads can start without the browser check. This part is still being tested.

## Phone and PC

- **Web keyboard:** scan the QR code or open [overdriveps5.dev/keyboard](https://overdriveps5.dev/keyboard) to type or paste links and text from your phone or PC (#156, #202).
- **Overdrive Link downloads:** time left, Reconnect for expired links, and unfinished downloads first.
- **Overdrive Link sources:** version, region and firmware details, plus the same PKG and TorBox questions as the app.
- **Overdrive Link on phones:** popular genres and easier scrolling.

## Issues closed

#134, #156, #180, #184, #191, #202, #207, #210, #212, #226, #227

## Thanks

- @akmarwah03 for the ideas behind the time left and source info in Overdrive Link.

**New to Overdrive?** Download `Overdrive.exfat` below and follow the [install guide](https://overdriveps5.dev/guide).

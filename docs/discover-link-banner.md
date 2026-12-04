# Discover: Overdrive Link banner

The banner appears immediately after You might like (PopularRail), before
Recently added. It follows the approved PC preview: the website laptop/phone
illustration, dark HomeLink background at 65% opacity with a 240px right offset,
34px brand mark, and the site's chain icon. It contains no gameplay badge,
device icon row or device/console caption.

The local PNGs are prepared at display size: 1824 x 326 for the flattened
background and 650 x 300 for the transparent device illustration. The background
already includes its dark gradient and opacity; rendering adds no opacity layer.
NearSection keeps both images subject to the same release policy as other rails.
No network, service connection or pairing is started when the banner mounts.

The action uses Button2 with the standard primary style and plain FocusRing
(halo=false), matching the Discover buttons. Its focus key is linkPromo:connect.
All PopularRail cards go down to this button. Up returns to the last focused
PopularRail item. Left and Right remain on the button. Down enters the next
section heading, preserving access to its See all action. That heading goes Up
to the banner. With no Added rail, normal geometry enters the next visible rail,
and CDN Up navigation preserves its heading before returning to the banner.
The banner is a scrollAnchor, so focusing its button reveals the whole card.

The action pushes the existing settings screen with page=remote. Settings opens
RemoteSetup directly, using the existing QR/code and pairing behavior. Closing
that direct entry pops Settings; NavProvider restores linkPromo:connect. Opening
RemoteSetup from the normal Settings page still returns to settings:remote.

Five compact strings are present in all 19 supported locale files. Description
and gameplay copy are separate lines. German uses Weiterspielen. Weiterladen.
and Geraet verbinden (with the locale's correct umlaut in the actual translation).
RTL locales mirror the copy, artwork placement and action direction while keeping
the product name left-to-right.

Validation: app/runtime/remote tests, real FocusManager movement and return tests,
actual SettingsScreen direct-entry and normal-entry tests, ICU/key checks for all
locales, and PC text-fit checks in Chromium and WebKit. The PC renderer evaluates
the actual LinkBanner and Button2 source with host adapters; it does not replace
verification of native font rendering, scrolling and controller input on PS5.
No PS5 binary was built for this change.

# Third-Party Notices — StarScout 1.1.7

StarScout 1.1.7 is a clean-room rewrite. The application bundle contains only original source and
the user-supplied Starry Cat artwork. No third-party JavaScript/CSS library, CDN, analytics SDK,
package manager dependency or upstream project source is bundled.

## Bundled assets

### Starry Cat icon set

- Files: `StarScout/Assets.xcassets/AppIcon.appiconset/icon-1024.png` and `StarScout/Web/icons/*.png`.
- Origin: AI-generated artwork commissioned by the project owner; the owner retains copyright.
- Status: retained unchanged from the product's visual identity.

## Platform frameworks

SwiftUI, UIKit and WebKit are Apple platform frameworks linked by Xcode from the iOS SDK. They are
not redistributed as part of this repository and are governed by Apple's SDK agreements.

## Colour reference

The language colour dots in `StarScout/Web/data.js` follow commonly used GitHub Linguist palette
values for visual consistency. GitHub Linguist is open source under the MIT License
(Copyright (c) 2011-2026 GitHub, Inc. and contributors). Only plain colour values are used; no
source code from Linguist is included.

## Network services (not bundled)

The app is a read-only client for public services. It contains no credentials and redistributes
nothing from these services. Their availability and terms are controlled by their operators.

| Service | Used for | Notes |
| --- | --- | --- |
| GitHub REST API (`api.github.com`) | discovery, search, releases, public user repositories | anonymous requests; rate limited by GitHub |
| GitHub raw content (`raw.githubusercontent.com`) | public README documents | read-only |
| `gh-proxy.com` and `gh.llkk.cc` | optional download acceleration mirror | third-party mirrors selected by the user's network; responses are passed through untouched |
| Google translate endpoint (`translate.googleapis.com`) | online translation channel | used only when the online channel is reachable; no translation service SDK is bundled |

Translation first tries the online Google endpoint; when it is unreachable, times out or returns an
empty result, the app falls back to Apple's on-device Translation framework. No translation
third-party SDK is bundled.

## Upstream project relationship

This rewrite was developed without copying source from the previous StarScout web layer or from
any upstream store project. It is an independent implementation of the published feature brief.
Product names mentioned in the rewrite ticket or acceptance report remain the property of their
respective owners and are used only for identification.

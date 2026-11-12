---
name: Android text-selection toolbar
description: Native text-selection and link-preview behavior in the Capacitor Android WebView.
---

In the Capacitor Android WebView, long-press text selection opens Android's native Cut/Copy floating toolbar. CSS text color and `::selection` styling do not control the toolbar labels or background. Set `android:colorBackgroundFloating`, `android:textColorPrimary`, and `android:textColorSecondary` on the theme actually active for the Activity. A `postSplashScreenTheme` only takes effect when the app installs AndroidX SplashScreen; if it does not, also style the launch theme assigned to the Activity.

CSS `user-select: none` does not suppress the WebView's native long-press link preview/action popup. To remove native selection and link popups from app surfaces while retaining editing controls, consume the WebView long-click except when `HitTestResult` is `EDIT_TEXT_TYPE`.

**Why:** The launch theme can remain active when AndroidX SplashScreen is not installed in `MainActivity`, so colors added only to the post-splash theme do not affect the native text-selection toolbar.

**Why:** The native WebView context popup is separate from DOM text selection, so a CSS-only fix can leave URL previews visible.

**How to apply:** For Android text/link popup issues, consume non-editor long presses in a WebView `OnLongClickListener`; allow actual editable fields to retain Android's editing menu. For native popup contrast issues, inspect the active Activity theme and splash installation.

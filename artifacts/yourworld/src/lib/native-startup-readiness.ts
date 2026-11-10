/** Only the first native launch handoff uses this gate, never later navigation. */
export function isNativeStartupContentReady(
  pathname: string,
  hasElement: (selector: string) => boolean,
) {
  if (hasElement('[data-testid="startup-feed-skeleton"]')) return false;
  if (pathname === "/") {
    return (
      hasElement('[data-native-startup-shell-ready="true"]') ||
      hasElement('[data-native-feed-ready="true"]')
    );
  }
  // Sign-in/deep links must not wait for a home feed that is not being opened.
  return hasElement(".yw-app-scroll-container > *");
}

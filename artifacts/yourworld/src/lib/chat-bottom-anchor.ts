type ScrollViewport = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

/** Follow delayed media/layout growth only while the reader is at the bottom. */
export function createChatBottomAnchor(viewport: ScrollViewport) {
  let following = true;
  return {
    onScroll() {
      following = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 48;
    },
    onResize() {
      if (following) viewport.scrollTop = viewport.scrollHeight;
    },
  };
}

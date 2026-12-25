/**
 * 手机浏览器防误触：禁止双击放大、双指缩放、长按菜单、下拉刷新。
 * （iOS Safari 会忽略 viewport 里的 user-scalable=no，必须用手势事件拦截。）
 */
export function installMobileGuards(): void {
  const opts = { passive: false } as AddEventListenerOptions;
  let lastTouchEnd = 0;

  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      if (now - lastTouchEnd < 320) e.preventDefault();
      lastTouchEnd = now;
    },
    opts,
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if ((e as TouchEvent).touches.length > 1) e.preventDefault();
    },
    opts,
  );
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(name, (e) => e.preventDefault(), opts);
  }
  document.addEventListener('dblclick', (e) => e.preventDefault(), opts);
  document.addEventListener('contextmenu', (e) => {
    if ((e.target as HTMLElement | null)?.closest?.('.touch-root, canvas')) e.preventDefault();
  });
}

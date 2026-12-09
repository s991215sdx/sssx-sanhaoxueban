/** v303：移动端始终回登录后的首页；桌面端保留浏览器历史后退。 */
export function resolveBackTarget(isMobile: boolean, canGoBack: boolean): "/" | -1 {
  return isMobile || !canGoBack ? "/" : -1;
}

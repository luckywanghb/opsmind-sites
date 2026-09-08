import * as React from 'react';

/**
 * Keep the modal inspector lifecycle aligned with the CSS breakpoint that
 * switches the workspace to its in-flow desktop inspector.
 */
export const DESKTOP_INSPECTOR_BREAKPOINT = 1280;

const DESKTOP_INSPECTOR_MEDIA_QUERY = `(min-width: ${DESKTOP_INSPECTOR_BREAKPOINT}px)`;

export function shouldRenderInspectorSheet(
  inspectorOpen: boolean,
  isDesktopViewport: boolean,
): boolean {
  return inspectorOpen && !isDesktopViewport;
}

export function useIsDesktopInspectorViewport(): boolean {
  const [isDesktopViewport, setIsDesktopViewport] = React.useState(false);

  React.useEffect(() => {
    const mediaQuery = window.matchMedia(DESKTOP_INSPECTOR_MEDIA_QUERY);
    const update = () => setIsDesktopViewport(mediaQuery.matches);

    update();
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);

  return isDesktopViewport;
}

export interface PhoneDetectionEnv {
  maxTouchPoints?: number;
  coarsePointer?: boolean;
  userAgent?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  queryForcePhone?: boolean;
}

export interface SafeEnvNavigator {
  maxTouchPoints?: number;
  userAgent?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
}

/**
 * Identifies phones (Android Chrome, iPhone Safari, mobile handsets) without
 * misclassifying standard desktop browsers or desktop Playwright viewports.
 */
export function detectPhoneDevice(env?: PhoneDetectionEnv): boolean {
  if (env?.queryForcePhone) return true;

  const ua =
    env?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (/Android|iPhone|iPod|Windows Phone|Mobile/i.test(ua)) {
    return true;
  }

  const coarsePointer =
    env?.coarsePointer ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false);
  const maxTouchPoints =
    env?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);
  const vw =
    env?.viewportWidth ??
    (typeof window !== 'undefined' ? window.innerWidth : 1280);
  const vh =
    env?.viewportHeight ??
    (typeof window !== 'undefined' ? window.innerHeight : 720);
  const minEdge = Math.min(vw, vh);

  return coarsePointer && maxTouchPoints > 0 && minEdge <= 600;
}

export function shouldShowRotatePrompt(
  viewportWidth: number,
  viewportHeight: number,
  isPhone: boolean,
  dismissed: boolean,
): boolean {
  if (!isPhone || dismissed) return false;
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;
  return viewportHeight > viewportWidth;
}

export function isLowMemoryDevice(nav?: SafeEnvNavigator): boolean {
  const source =
    nav ??
    (typeof navigator !== 'undefined'
      ? (navigator as unknown as SafeEnvNavigator)
      : undefined);
  if (!source) return false;
  if (typeof source.deviceMemory === 'number' && source.deviceMemory <= 2) {
    return true;
  }
  if (typeof source.hardwareConcurrency === 'number' && source.hardwareConcurrency <= 2) {
    return true;
  }
  return false;
}

export function tryLockLandscapeOrientation(): void {
  if (typeof screen === 'undefined') return;
  const orientation = screen.orientation as
    | (ScreenOrientation & { lock?: (mode: string) => Promise<void> })
    | undefined;
  if (orientation && typeof orientation.lock === 'function') {
    void orientation.lock('landscape').catch(() => {
      // Unsupported in iPhone Safari or non-fullscreen Chrome; rotate prompt covers this cleanly.
    });
  }
}

export function readEffectiveViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1600, height: 900 };
  }
  const vv = window.visualViewport;
  const width = Math.max(1, Math.round(vv?.width ?? window.innerWidth));
  const height = Math.max(1, Math.round(vv?.height ?? window.innerHeight));
  return { width, height };
}

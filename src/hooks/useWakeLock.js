import { useEffect, useState } from 'react';

/**
 * 화면 꺼짐 방지 (Screen Wake Lock API)
 * - enabled가 true인 동안 화면 잠금을 요청하고, false가 되면 해제
 * - 탭이 백그라운드로 가면 브라우저가 자동 해제 → 다시 보이면(visibilitychange) 재요청
 * - 지원하지 않거나 거부되면 조용히 넘어감 (에러·알림 없음)
 * @returns { supported, active }
 */
export function useWakeLock(enabled) {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator && window.isSecureContext;
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!supported || !enabled) return undefined;
    let sentinel = null;
    let pending = false;
    let cancelled = false;

    const request = async () => {
      if (cancelled || pending || sentinel || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const s = await navigator.wakeLock.request('screen');
        if (cancelled) {
          s.release().catch(() => {});
          return;
        }
        sentinel = s;
        setActive(true);
        s.addEventListener('release', () => {
          if (sentinel === s) sentinel = null;
          setActive(false);
        });
      } catch {
        setActive(false); // 배터리 절약 모드 등으로 거부 → 조용히 무시
      } finally {
        pending = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') request();
    };

    request();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) sentinel.release().catch(() => {});
      sentinel = null;
      setActive(false);
    };
  }, [supported, enabled]);

  return { supported, active };
}

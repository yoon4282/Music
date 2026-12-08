import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

let apiPromise = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(window.YT);
      };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

/**
 * YouTube IFrame Player API 래퍼.
 * - item({ id, videoId })이 바뀌면 loadVideoById로 즉시 재생
 * - 곡이 끝나면(onStateChange === 0 / YT.PlayerState.ENDED) onEnded 호출
 */
const YouTubePlayer = forwardRef(function YouTubePlayer(
  { item, startAt = 0, initialVolume = null, onEnded, onPlayingChange, onError },
  ref,
) {
  const startAtRef = useRef(startAt); // 플레이어를 다시 만들 때 이어서 재생할 위치(초)
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const [ready, setReady] = useState(false);
  const cb = useRef({});
  const loadedItemRef = useRef(null); // 지금 플레이어에 올라간 곡 (에러가 어느 곡 것인지 판단용)
  cb.current = { onEnded, onPlayingChange, onError };

  // ── 볼륨 페이드 ──
  // volumeRef: 사용자가 맞춘 볼륨(유튜브 플레이어 볼륨 조절 반영). 페이드 중에는 갱신하지 않음
  const volumeRef = useRef(initialVolume);
  const fadeTimerRef = useRef(null);
  const fadeDoneRef = useRef(null);
  const pendingFadeInRef = useRef(null); // 재생이 실제로 시작되면(상태 1) 이 볼륨까지 페이드 인

  const isFading = () => fadeTimerRef.current !== null || pendingFadeInRef.current !== null;
  /** 지금 기준이 되는 사용자 볼륨 (페이드 중이 아니면 플레이어에서 읽어 갱신) */
  const userVolume = () => {
    const p = playerRef.current;
    if (!isFading()) {
      const v = p?.getVolume?.();
      if (typeof v === 'number' && v > 0) volumeRef.current = v;
    }
    return volumeRef.current ?? 100;
  };
  const stopFade = () => {
    clearInterval(fadeTimerRef.current);
    fadeTimerRef.current = null;
    fadeDoneRef.current?.();
    fadeDoneRef.current = null;
  };
  /** from → to 볼륨으로 ms 동안 변경 */
  const fade = (from, to, ms) =>
    new Promise((resolve) => {
      stopFade();
      const p = playerRef.current;
      if (!p?.setVolume || p.isMuted?.()) return resolve();
      const steps = Math.max(1, Math.round(ms / 30));
      let i = 0;
      p.setVolume(from);
      fadeDoneRef.current = resolve;
      fadeTimerRef.current = setInterval(() => {
        i += 1;
        p.setVolume(Math.round(from + ((to - from) * i) / steps));
        if (i >= steps) stopFade();
      }, ms / steps);
    });

  useImperativeHandle(ref, () => ({
    getCurrentTime: () => playerRef.current?.getCurrentTime?.() ?? 0,
    /** 볼륨 조절 창에서 정한 볼륨 (0~100). 페이드 중이면 페이드를 멈추고 바로 적용 */
    setUserVolume: (v) => {
      const p = playerRef.current;
      const vol = Math.max(0, Math.min(100, Math.round(v)));
      volumeRef.current = vol;
      if (pendingFadeInRef.current !== null) {
        pendingFadeInRef.current = vol; // 곡이 시작되면 이 볼륨까지 페이드 인
        return;
      }
      if (fadeTimerRef.current !== null) stopFade();
      p?.setVolume?.(vol);
      if (vol > 0 && p?.isMuted?.()) p.unMute?.();
    },
    setMuted: (muted) => {
      const p = playerRef.current;
      if (muted) p?.mute?.();
      else p?.unMute?.();
    },
    /** 화면의 볼륨 표시를 맞추기 위한 현재 값 (페이드 중에는 사용자 볼륨) */
    getVolumeState: () => {
      const p = playerRef.current;
      if (!p?.getVolume) return null;
      return { volume: isFading() ? volumeRef.current ?? 100 : userVolume(), muted: Boolean(p.isMuted?.()) };
    },
    /** 재생 중이면 볼륨을 0까지 줄임 (스킵 전에 사용). 재생 중이 아니면 바로 끝남 */
    fadeOut: async (ms = 300) => {
      const p = playerRef.current;
      if (p?.getPlayerState?.() !== 1) return;
      const v = userVolume();
      pendingFadeInRef.current = null;
      await fade(p.getVolume?.() ?? v, 0, ms);
    },
    /** 재생 ↔ 일시정지 (일시정지는 페이드 아웃 후, 재생은 페이드 인) */
    toggle: async (ms = 300) => {
      const p = playerRef.current;
      if (!p?.getPlayerState) return;
      const v = userVolume();
      if (p.getPlayerState() === 1) {
        pendingFadeInRef.current = null;
        await fade(p.getVolume?.() ?? v, 0, ms);
        p.pauseVideo();
        p.setVolume?.(v); // 멈춘 뒤 볼륨 표시는 원래대로
      } else {
        stopFade();
        p.setVolume?.(0);
        pendingFadeInRef.current = v;
        p.playVideo();
      }
    },
  }));

  useEffect(() => {
    let cancelled = false;
    loadYouTubeApi().then((YT) => {
      if (cancelled || !containerRef.current) return;
      const mount = document.createElement('div');
      containerRef.current.appendChild(mount);
      playerRef.current = new YT.Player(mount, {
        width: '100%',
        height: '100%',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, origin: window.location.origin },
        events: {
          onReady: () => {
            if (cancelled) return;
            // 저장해 둔 볼륨으로 시작
            if (volumeRef.current !== null) playerRef.current?.setVolume?.(volumeRef.current);
            setReady(true);
          },
          onStateChange: (e) => {
            if (e.data === 0) {
              // ENDED → 다음 곡
              cb.current.onPlayingChange?.(false);
              cb.current.onEnded?.();
            } else if (e.data === 1) {
              cb.current.onPlayingChange?.(true);
              // 실제로 소리가 나기 시작할 때 페이드 인
              const target = pendingFadeInRef.current;
              if (target !== null) {
                pendingFadeInRef.current = null;
                fade(0, target, 300);
              }
            }
            else if (e.data === 2) cb.current.onPlayingChange?.(false);
          },
          // 2: 잘못된 ID, 5: HTML5 오류, 100: 삭제/비공개, 101·150: 퍼가기 금지
          onError: (e) => cb.current.onError?.(e.data, loadedItemRef.current),
        },
      });
    });
    return () => {
      cancelled = true;
      clearInterval(fadeTimerRef.current);
      try { playerRef.current?.destroy(); } catch { /* ignore */ }
      playerRef.current = null;
    };
  }, []);

  const itemKey = item?.id;
  const videoId = item?.videoId;
  useEffect(() => {
    if (!ready) return;
    const p = playerRef.current;
    loadedItemRef.current = item || null;
    if (videoId) {
      // 새 곡은 볼륨 0에서 시작 → 재생이 시작되면 페이드 인
      const v = userVolume();
      stopFade();
      p.setVolume?.(0);
      pendingFadeInRef.current = v;
      p.loadVideoById({ videoId, startSeconds: startAtRef.current || 0 });
      startAtRef.current = 0; // 이어보기는 첫 곡에만 적용
    } else p.stopVideo();
    // 같은 영상이 연속으로 예약돼도 다시 로드되도록 item.id를 기준으로 동작
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, ready]);

  return <div ref={containerRef} className="yt-host absolute inset-0" />;
});

export default YouTubePlayer;

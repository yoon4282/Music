import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ListMusic, LogIn, Music, RefreshCw, Sun } from 'lucide-react';
import YouTubePlayer from '../components/YouTubePlayer.jsx';
import PlayerControls from '../components/PlayerControls.jsx';
import QrPanel from '../components/QrPanel.jsx';
import QueueList from '../components/QueueList.jsx';
import AddSongForm from '../components/AddSongForm.jsx';
import StartOverlay from '../components/StartOverlay.jsx';
import Toasts from '../components/Toasts.jsx';
import { useHostRoom } from '../hooks/useHostRoom.js';
import { useToasts } from '../hooks/useToasts.js';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { SAVE_INTERVAL, loadPosition, savePosition } from '../lib/position.js';
import { eulReul, shortTitle } from '../lib/josa.js';
import { findItem, loadState, queueReducer, saveState } from '../lib/queue.js';
import { HOST_REQUESTER } from '../lib/identity.js';
import { canRemove, canSkipDirectly, effectiveVoters, neededVotes, toggleVote } from '../lib/permissions.js';
import { QUEUE_RULES, checkAdd, countQueuedBy } from '../lib/rules.js';
import { SEARCH_ENABLED, fetchVideoMeta, thumbnailUrl } from '../lib/youtube.js';
import { randomId } from '../lib/id.js';
import { SEARCH_COST, currentUsage, loadUsage, saveUsage } from '../lib/quota.js';
import QuotaRing from '../components/QuotaRing.jsx';
import VolumeControl from '../components/VolumeControl.jsx';

const YT_LOGIN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&continue=' +
  encodeURIComponent('https://www.youtube.com/');

const VOLUME_KEY = 'jukebox:volume';
const readVolume = () => {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return localStorage.getItem(VOLUME_KEY) !== null && v >= 0 && v <= 100 ? v : 100;
  } catch {
    return 100;
  }
};

const KEEP_AWAKE_KEY = 'jukebox:keep-awake';
const readKeepAwake = () => {
  try {
    return localStorage.getItem(KEEP_AWAKE_KEY) !== 'off'; // 기본값: 켜짐
  } catch {
    return true;
  }
};

const PLAYER_ERRORS = {
  2: '잘못된 영상 ID',
  5: '플레이어 오류',
  100: '삭제되었거나 비공개 영상',
  101: '퍼가기가 허용되지 않은 영상',
  150: '퍼가기가 허용되지 않은 영상',
};

export default function HostView() {
  const [state, dispatch] = useReducer(queueReducer, undefined, loadState);
  const [started, setStarted] = useState(false);
  const [usageRaw, setUsageRaw] = useState(loadUsage);
  const [, setTick] = useState(0); // 날짜 변경(초기화) 반영용
  const usage = currentUsage(usageRaw);
  const [playerKey, setPlayerKey] = useState(0); // 바뀌면 플레이어를 새로 만듦 (로그인 반영)
  // 새로고침 전에 듣던 위치 (같은 곡일 때만) → 첫 곡을 그 위치부터 재생
  const [resumeAt, setResumeAt] = useState(() => loadPosition(state.current?.id));
  const [loginOpened, setLoginOpened] = useState(false);
  const playerRef = useRef(null);
  const { toasts, push } = useToasts();
  const restoredCount = useMemo(() => (state.current ? 1 : 0) + state.queue.length, []); // eslint-disable-line

  // 스킵 투표: 현재 곡 id + 투표한 게스트 ID 목록 (곡이 바뀌면 자동으로 무효)
  const [votes, setVotes] = useState({ itemId: null, voters: [] });

  // 콜백 안에서 항상 최신 값을 보기 위한 ref
  const stateRef = useRef(state);
  const votesRef = useRef(votes);
  const connectedRef = useRef(new Set()); // 지금 접속한 게스트 ID
  const roomApiRef = useRef({ sendToGuest: () => {}, broadcast: () => {} });
  stateRef.current = state;
  votesRef.current = votes;

  useEffect(() => saveState(state), [state]);

  // 재생 위치를 5초마다 + 페이지를 떠날 때 저장
  useEffect(() => {
    if (!started) return undefined;
    const save = () => {
      const cur = stateRef.current.current;
      const t = playerRef.current?.getCurrentTime?.();
      if (cur && t > 0) savePosition(cur.id, t);
    };
    const timer = setInterval(save, SAVE_INTERVAL);
    window.addEventListener('pagehide', save);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [started]);

  // ① 재생 중이거나 대기열이 있으면 탭 닫기·새로고침 전에 경고
  //    (취소하면 pagehide가 안 일어나므로 게스트 연결도 그대로 유지됨)
  const hasSession = Boolean(state.current) || state.queue.length > 0;
  useEffect(() => {
    if (!hasSession) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = ''; // 구형 브라우저용. 문구는 브라우저 기본 문구로 표시됨
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasSession]);

  // 볼륨 (기기에 저장). 유튜브 플레이어 자체 조절과도 1초마다 맞춤
  const [volume, setVolume] = useState(readVolume);
  const [muted, setMuted] = useState(false);
  const changeVolume = (v) => {
    setVolume(v);
    if (v > 0) setMuted(false);
    playerRef.current?.setUserVolume?.(v);
    try { localStorage.setItem(VOLUME_KEY, String(v)); } catch { /* ignore */ }
  };
  const toggleMute = () => {
    const next = !(muted || volume === 0);
    if (!next && volume === 0) return changeVolume(50); // 0에서 음소거 해제 → 들리는 볼륨으로
    setMuted(next);
    playerRef.current?.setMuted?.(next);
  };
  useEffect(() => {
    if (!started) return undefined;
    const t = setInterval(() => {
      const st = playerRef.current?.getVolumeState?.();
      if (!st) return;
      setVolume((v) => (v === st.volume ? v : st.volume));
      setMuted((m) => (m === st.muted ? m : st.muted));
    }, 1000);
    return () => clearInterval(t);
  }, [started, playerKey]);

  // ② 재생 중에는 화면 꺼짐 방지 (토글로 끄기 가능, 설정은 기기에 저장)
  const [keepAwake, setKeepAwake] = useState(readKeepAwake);
  const wake = useWakeLock(started && keepAwake && state.isPlaying);
  const toggleKeepAwake = () => {
    setKeepAwake((v) => {
      try { localStorage.setItem(KEEP_AWAKE_KEY, v ? 'off' : 'on'); } catch { /* ignore */ }
      return !v;
    });
  };

  // 제목을 불러오는 중인 추가 요청 (동시에 같은 곡·제한 초과 요청이 들어와도 걸러내기 위함)
  // 항목은 실제로 대기열에 반영된 뒤(아래 effect) 지움
  const pendingAddsRef = useRef([]); // [{ key, itemId, videoId, requesterId }]
  useEffect(() => {
    const present = new Set([state.current?.id, ...state.queue.map((it) => it.id)]);
    pendingAddsRef.current = pendingAddsRef.current.filter((p) => !p.itemId || !present.has(p.itemId));
  }, [state]);

  // 재생 오류 처리 상태: 이미 처리 중인 곡 id와 예약된 타이머 (같은 곡 중복 처리·무한 루프 방지)
  const playErrorRef = useRef({ itemId: null, timer: null });
  useEffect(() => () => clearTimeout(playErrorRef.current.timer), []);

  // 곡이 바뀌면 투표 초기화
  useEffect(() => {
    setVotes({ itemId: state.current?.id ?? null, voters: [] });
  }, [state.current?.id]);

  /**
   * 페이드 아웃(0.3초) 후 다음 곡
   * 페이드 중에 스킵이 또 들어와도(호스트 버튼·게스트·투표) 한 곡만 넘김
   */
  const skippingRef = useRef(null);
  const fadeNext = useCallback(async () => {
    const cur = stateRef.current.current;
    if (!cur || skippingRef.current === cur.id) return;
    skippingRef.current = cur.id;
    try {
      await playerRef.current?.fadeOut?.(300);
    } finally {
      skippingRef.current = null;
    }
    if (stateRef.current.current?.id === cur.id) dispatch({ type: 'NEXT' });
  }, []);

  /** 투표 결과 확인 → 과반수면 다음 곡 */
  const checkVotes = useCallback(
    (nextVotes) => {
      const cur = stateRef.current.current;
      if (!cur) return false;
      const valid = effectiveVoters(nextVotes, cur.id, connectedRef.current);
      if (valid.length > 0 && valid.length >= neededVotes(connectedRef.current.size)) {
        fadeNext();
        push('🗳️ 스킵 투표 통과! 다음 곡으로 넘어가요');
        roomApiRef.current.broadcast({ type: 'toast', message: '🗳️ 스킵 투표 통과! 다음 곡으로 넘어가요' });
        return true;
      }
      return false;
    },
    [push, fadeNext],
  );

  /**
   * 호스트/게스트 공통 액션 처리 (호스트가 유일한 진실의 원천)
   * ctx = { nickname, guestId, isHost, reply, resync }
   * 게스트 메시지는 조작될 수 있으므로 권한은 반드시 여기서 확인
   */
  const handleAction = useCallback(
    async (action, ctx) => {
      const { nickname, guestId, isHost, reply } = ctx;
      const actor = { isHost: Boolean(isHost), guestId: guestId || null };
      switch (action.type) {
        case 'add': {
          const videoId = String(action.videoId || '');
          if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
          const requesterId = actor.isHost ? HOST_REQUESTER : actor.guestId;
          // 중복·1인당 제한은 호스트가 판단 (게스트 화면은 결과만 받음)
          const verdict = checkAdd({
            state: stateRef.current,
            pending: pendingAddsRef.current,
            videoId,
            actor,
            rules: QUEUE_RULES,
          });
          if (!verdict.ok) {
            reply({ type: 'toast', message: verdict.message, kind: 'error' });
            return;
          }
          const pendingEntry = { key: randomId(8), itemId: null, videoId, requesterId };
          pendingAddsRef.current = [...pendingAddsRef.current, pendingEntry];
          const meta = action.title
            ? {
                title: String(action.title).slice(0, 200),
                author: String(action.author || '').slice(0, 100),
                thumbnail: thumbnailUrl(videoId),
              }
            : await fetchVideoMeta(videoId);
          const duration = Number.isInteger(action.duration) && action.duration > 0 && action.duration <= 86400 ? action.duration : undefined;
          const item = { id: randomId(12), videoId, ...meta, duration, requestedBy: nickname, requesterId, addedAt: Date.now() };
          pendingEntry.itemId = item.id; // 대기열에 반영되면 pending에서 빠짐
          dispatch({ type: 'ADD', item });
          reply({ type: 'toast', message: `🎵 “${meta.title}” 예약 완료` });
          // 게스트가 신청하면 호스트 화면에 알림 (조사는 제목 끝 글자에 맞춤)
          if (!actor.isHost) push(`${nickname}님이 “${shortTitle(meta.title)}”${eulReul(meta.title)} 신청했어요`);
          break;
        }
        case 'remove': {
          const item = findItem(stateRef.current, action.id);
          if (!item) {
            ctx.resync?.();
            return;
          }
          if (!canRemove(item, actor)) {
            // 권한 없음 → 거부하고, 게스트 화면을 원래대로 되돌림
            reply({ type: 'toast', message: '본인이 신청한 곡만 삭제할 수 있어요.', kind: 'error' });
            ctx.resync?.();
            return;
          }
          dispatch({ type: 'REMOVE', id: item.id });
          // 남의 곡을 지웠으면(= 호스트가 삭제) 신청자에게 알림
          if (item.requesterId && item.requesterId !== HOST_REQUESTER && item.requesterId !== actor.guestId) {
            roomApiRef.current.sendToGuest(item.requesterId, {
              type: 'toast',
              message: `호스트가 곡을 삭제했어요: “${item.title}”`,
              kind: 'error',
            });
          }
          break;
        }
        case 'reorder':
          dispatch({ type: 'REORDER', activeId: action.activeId, overId: action.overId });
          break;
        case 'skip': {
          const cur = stateRef.current.current;
          if (!cur) return;
          if (canSkipDirectly(cur, actor)) {
            fadeNext();
            if (!actor.isHost) push(`${nickname} 님이 자기 곡을 스킵했어요`);
            return;
          }
          if (!actor.guestId) {
            reply({ type: 'toast', message: '스킵 투표를 하려면 페이지를 새로고침해 주세요.', kind: 'error' });
            return;
          }
          // 그 외 게스트 → 스킵 투표 (다시 누르면 취소)
          const { votes: nextVotes, voted } = toggleVote(votesRef.current, cur.id, actor.guestId);
          votesRef.current = nextVotes;
          setVotes(nextVotes);
          if (checkVotes(nextVotes)) return;
          const count = effectiveVoters(nextVotes, cur.id, connectedRef.current).length;
          const need = neededVotes(connectedRef.current.size);
          reply({
            type: 'toast',
            message: voted ? `스킵에 투표했어요 (${count}/${need})` : `스킵 투표를 취소했어요 (${count}/${need})`,
          });
          break;
        }
        case 'toggle':
          playerRef.current?.toggle();
          break;
        case 'search':
          // 게스트·호스트가 검색 API를 쓸 때마다 사용량 집계
          setUsageRaw((prev) => {
            const cur = currentUsage(prev);
            const next = action.exhausted
              ? { ...cur, exhausted: true }
              : { ...cur, units: cur.units + SEARCH_COST };
            saveUsage(next);
            return next;
          });
          break;
        default:
      }
    },
    [push, checkVotes],
  );

  const local = useCallback(
    (action) =>
      handleAction(action, {
        nickname: '호스트',
        guestId: null,
        isHost: true,
        reply: (m) => push(m.message, m.kind),
      }),
    [handleAction, push],
  );

  // 매분 날짜 확인 → 태평양 시간 자정이 지나면 사용량 0으로
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

  const roomState = useMemo(
    () => ({ ...state, searchUsage: SEARCH_ENABLED ? usage : null, votes }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, usage.day, usage.units, usage.exhausted, votes],
  );

  /** 게스트 한 명에게 보낼 상태: 신청자 ID는 빼고 본인 곡 여부(mine)·스킵 정보만 */
  const getStateFor = useCallback(
    (guestId) => {
      const view = (it) => {
        if (!it) return null;
        const { requesterId, ...rest } = it;
        return { ...rest, mine: Boolean(guestId) && requesterId === guestId };
      };
      const cur = roomState.current;
      const valid = effectiveVoters(roomState.votes, cur?.id, connectedRef.current);
      return {
        current: view(cur),
        queue: roomState.queue.map(view),
        isPlaying: roomState.isPlaying,
        searchUsage: roomState.searchUsage,
        limits: {
          maxQueued: QUEUE_RULES.maxQueuedPerGuest,
          myQueued: countQueuedBy(roomState.queue, guestId),
        },
        skip: {
          votes: valid.length,
          needed: neededVotes(connectedRef.current.size),
          voted: Boolean(guestId) && valid.includes(guestId),
          canSkip: canSkipDirectly(cur, { isHost: false, guestId }),
        },
      };
    },
    [roomState],
  );

  /**
   * 재생할 수 없는 영상(onError 2·5·100·101·150)
   * - 호스트·게스트 모두에게 알림 → 1.5초 뒤 다음 곡 (대기열이 비면 대기 상태)
   * - 무한 루프 방지: ① 다른 곡의 늦게 도착한 에러는 무시 ② 같은 곡은 한 번만 처리
   *   ③ 1.5초 사이에 곡이 바뀌었으면(수동 스킵 등) 넘기지 않음. 넘길 때마다 대기열이 한 곡씩 줄어드니 반드시 끝남
   */
  const handlePlayerError = useCallback(
    (code, failedItem) => {
      const cur = stateRef.current.current;
      if (!cur || (failedItem && failedItem.id !== cur.id)) return; // ①
      if (playErrorRef.current.itemId === cur.id) return; // ②
      clearTimeout(playErrorRef.current.timer);
      const hasNext = stateRef.current.queue.length > 0;
      const message = hasNext
        ? `재생할 수 없는 영상이라 다음 곡으로 넘어가요: “${cur.title}”`
        : `재생할 수 없는 영상이라 넘어가요: “${cur.title}” (대기열이 비어 대기 상태로 전환)`;
      console.warn(`YouTube 재생 오류 ${code} (${PLAYER_ERRORS[code] || '알 수 없음'}):`, cur.videoId);
      push(message, 'error');
      roomApiRef.current.broadcast({ type: 'toast', message, kind: 'error' });
      dispatch({ type: 'SET_PLAYING', value: false });
      const timer = setTimeout(() => {
        if (stateRef.current.current?.id === cur.id) dispatch({ type: 'NEXT' }); // ③
      }, 1500);
      playErrorRef.current = { itemId: cur.id, timer };
    },
    [push],
  );

  const { peerId, status, error, guests, sendToGuest, broadcast } = useHostRoom({
    enabled: true,
    state: roomState,
    getStateFor,
    onAction: handleAction,
  });
  roomApiRef.current = { sendToGuest, broadcast };
  connectedRef.current = new Set(guests.map((g) => g.guestId).filter(Boolean));

  // 접속자가 나가서 과반수 기준이 낮아지면 투표 재확인
  useEffect(() => {
    checkVotes(votesRef.current);
  }, [guests, checkVotes]);

  const hostVoteInfo = (() => {
    const valid = effectiveVoters(votes, state.current?.id, connectedRef.current).length;
    return valid > 0 ? `🗳️ 스킵 투표 ${valid}/${neededVotes(connectedRef.current.size)}` : null;
  })();

  const joinUrl = peerId ? `${window.location.origin}${window.location.pathname}?hostId=${peerId}` : '';

  return (
    // 2 : 1 그리드. 오른쪽 패널은 최소 22rem(352px)을 보장하고 남는 폭은 왼쪽 플레이어가 가져감
    <div className="min-h-dvh bg-zinc-950 md:grid md:h-dvh md:grid-cols-[minmax(0,2fr)_minmax(22rem,1fr)] md:overflow-hidden">
      {!started && <StartOverlay onStart={() => setStarted(true)} restoredCount={restoredCount} />}

      {/* ── 왼쪽(2): 플레이어 + 컨트롤 ── */}
      <main className="flex min-w-0 flex-col md:min-h-0 md:border-r md:border-zinc-900">
        <div className="relative aspect-video w-full bg-black md:aspect-auto md:flex-1">
          {started && (
            <YouTubePlayer
              key={playerKey}
              startAt={resumeAt}
              initialVolume={volume}
              ref={playerRef}
              item={state.current}
              onEnded={() => dispatch({ type: 'NEXT' })}
              onPlayingChange={(v) => dispatch({ type: 'SET_PLAYING', value: v })}
              onError={handlePlayerError}
            />
          )}
          {!state.current && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-zinc-950 via-zinc-900 to-violet-950/40 text-center">
              <Music className="h-14 w-14 text-violet-500/70" />
              <p className="text-lg font-semibold text-zinc-200">재생 대기 중</p>
              <p className="text-sm text-zinc-500">QR코드를 스캔해서 첫 곡을 예약해 주세요</p>
            </div>
          )}
        </div>
        <div className="border-t border-zinc-900 bg-zinc-950 px-4 py-3 sm:px-6 sm:py-4">
          <PlayerControls
            current={state.current}
            isPlaying={state.isPlaying}
            nextCount={state.queue.length}
            onToggle={() => playerRef.current?.toggle()}
            onSkip={() => local({ type: 'skip' })}
          />
          <div className="mt-3">
            <VolumeControl
              volume={volume}
              muted={muted}
              onChange={changeVolume}
              onToggleMute={toggleMute}
              disabled={!started}
            />
          </div>
          {hostVoteInfo && <p className="mt-2 text-xs font-medium text-amber-300">{hostVoteInfo}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {!loginOpened ? (
              <button
                type="button"
                onClick={() => {
                  window.open(YT_LOGIN_URL, 'yt-login', 'width=520,height=720');
                  setLoginOpened(true);
                }}
                className="flex items-center gap-1.5 rounded-lg bg-zinc-800 px-3 py-1.5 font-medium text-zinc-200 transition hover:bg-zinc-700"
              >
                <LogIn className="h-3.5 w-3.5" /> YouTube 로그인
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  // 로그인 쿠키를 반영하려면 플레이어를 새로 만들어야 함 → 현재 위치부터 이어서 재생
                  setResumeAt(Math.floor(playerRef.current?.getCurrentTime?.() || 0));
                  setPlayerKey((k) => k + 1);
                  setLoginOpened(false);
                  push('플레이어를 새로 불러왔어요. 로그인 상태가 적용됩니다.');
                }}
                className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white transition hover:bg-red-500"
              >
                <RefreshCw className="h-3.5 w-3.5" /> 로그인 완료 → 플레이어에 적용
              </button>
            )}
            <span className="text-zinc-500">
              {loginOpened
                ? '새 창에서 로그인을 마친 뒤 이 버튼을 눌러주세요'
                : '유튜브 프리미엄 계정으로 로그인하면 광고 없이 재생돼요'}
            </span>
            {wake.supported && (
              <button
                type="button"
                role="switch"
                aria-checked={keepAwake}
                onClick={toggleKeepAwake}
                title="재생하는 동안 화면이 꺼지지 않게 해요"
                className="ml-auto flex items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-zinc-300 transition hover:bg-zinc-800"
              >
                <Sun className={`h-3.5 w-3.5 ${wake.active ? 'text-amber-300' : 'text-zinc-500'}`} />
                화면 켜짐 유지
                <span
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition ${
                    keepAwake ? 'bg-violet-600' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute h-3 w-3 rounded-full bg-white transition-all ${keepAwake ? 'left-3.5' : 'left-0.5'}`}
                  />
                </span>
                <span data-wake-active={wake.active} className="text-[11px] text-zinc-500">
                  {!keepAwake ? '꺼짐' : wake.active ? '켜짐' : '재생하면 켜져요'}
                </span>
              </button>
            )}
          </div>
        </div>
      </main>

      {/* ── 오른쪽(1): 상단 QR / 하단 대기열 ── */}
      <aside className="flex min-w-0 flex-col gap-4 p-4 md:min-h-0">
        <QrPanel joinUrl={joinUrl} roomCode={peerId} status={status} error={error} guests={guests} onToast={push} />

        <section className="flex flex-col rounded-2xl border border-zinc-800 bg-zinc-900/40 md:min-h-0 md:flex-1">
          <header className="flex items-center justify-between gap-2 px-4 pt-4">
            <h2 className="flex items-center gap-2 font-semibold text-zinc-100">
              <ListMusic className="h-4 w-4 text-violet-400" /> 다음 곡
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs tabular-nums text-zinc-400">
                {state.queue.length}
              </span>
            </h2>
            <div className="ml-auto" />
            {state.queue.length > 1 && (
              <button
                type="button"
                onClick={() => window.confirm('대기열을 모두 비울까요?') && dispatch({ type: 'CLEAR' })}
                className="text-xs text-zinc-500 hover:text-red-400"
              >
                전체 삭제
              </button>
            )}
            {SEARCH_ENABLED && <QuotaRing usage={usage} />}
          </header>
          <div className="px-4 pt-3">
            <AddSongForm compact onAdd={(r) => local({ type: 'add', ...r })} onSearched={(r) => local({ type: 'search', ...r })} />
          </div>
          <div className="scrollbar-thin flex-1 overflow-y-auto p-4 md:min-h-0">
            <QueueList
              items={state.queue}
              onReorder={(activeId, overId) => local({ type: 'reorder', activeId, overId })}
              onRemove={(id) => local({ type: 'remove', id })}
            />
          </div>
        </section>
      </aside>

      <Toasts toasts={toasts} />
    </div>
  );
}

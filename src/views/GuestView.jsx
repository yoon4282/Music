import { useEffect, useState } from 'react';
import { AlertTriangle, ListMusic, Loader2, Music, RefreshCw, SkipForward, Users, Vote, Wifi, WifiOff } from 'lucide-react';
import AddSongForm from '../components/AddSongForm.jsx';
import ShareButton from '../components/ShareButton.jsx';
import QuotaRing from '../components/QuotaRing.jsx';
import QueueList from '../components/QueueList.jsx';
import PlayerControls from '../components/PlayerControls.jsx';
import Toasts from '../components/Toasts.jsx';
import { useGuestRoom } from '../hooks/useGuestRoom.js';
import { useToasts } from '../hooks/useToasts.js';
import { myTurn } from '../lib/queue.js';

const NICK_KEY = 'jukebox:nickname';
const defaultNick = () => `게스트${Math.floor(100 + Math.random() * 900)}`;

function readNick() {
  try {
    return localStorage.getItem(NICK_KEY) || defaultNick();
  } catch {
    return defaultNick();
  }
}

/** 헤더 한 줄 상태 문구 */
function statusLabel(connState, mode) {
  if (connState === 'connected') return mode === 'relay' ? '연결됨 (중계 모드)' : '연결됨';
  if (connState === 'reconnecting') return '연결이 끊겨 다시 연결 중…';
  if (connState === 'failed') return '연결 실패';
  return mode === 'relay' ? '중계 모드로 연결 중…' : '호스트에 연결 중…';
}

const FAIL_TEXT = {
  'not-found': {
    title: '방이 종료됐거나 코드가 잘못됐어요',
    body: '호스트 화면이 켜져 있는지 확인하고, 호스트 화면의 QR을 다시 스캔해 주세요.',
  },
  timeout: {
    title: '호스트와 연결할 수 없어요',
    body: '호스트 화면이 켜져 있는지, 휴대폰 인터넷 연결이 괜찮은지 확인해 주세요.',
  },
};

/** "내 곡까지 N곡 남음" 배지 */
function MyTurnBadge({ room }) {
  const turn = myTurn(room);
  if (turn.kind === 'none') return null;
  const [text, tone] =
    turn.kind === 'playing'
      ? ['🎶 지금 내 곡이 재생 중이에요', 'bg-violet-500/20 text-violet-100 ring-violet-400/40']
      : turn.ahead === 0
        ? ['⏭️ 다음 곡이 내 곡이에요!', 'bg-emerald-500/15 text-emerald-100 ring-emerald-400/40']
        : [`⏳ 내 곡까지 ${turn.ahead}곡 남음`, 'bg-zinc-800 text-zinc-100 ring-zinc-700'];
  return (
    <p data-my-turn className={`rounded-xl px-3 py-2 text-center text-sm font-semibold ring-1 ${tone}`}>
      {text}
    </p>
  );
}

/** 연결 중·재연결 중·실패 안내 (연결되면 아무것도 안 보임) */
function ConnectionNotice({ connState, failReason, hostId, onRetry }) {
  if (connState === 'connected' || connState === 'connecting') return null;
  if (connState === 'reconnecting') {
    return (
      <div role="status" className="flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-amber-300" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">호스트와 연결이 끊겼어요</p>
          <p className="text-xs text-amber-100/70">자동으로 다시 연결하는 중이에요. 그동안은 신청·조작을 할 수 없어요.</p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 whitespace-nowrap rounded-lg bg-amber-400/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-400/30"
        >
          지금 다시 연결
        </button>
      </div>
    );
  }
  const text = FAIL_TEXT[failReason] || FAIL_TEXT.timeout;
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4">
      <div className="flex gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-300" />
        <div className="min-w-0">
          <p className="font-semibold text-red-100">{text.title}</p>
          <p className="mt-1 text-xs text-red-100/70">{text.body}</p>
          <p className="mt-1 text-xs text-red-100/50">
            방 코드 <span className="font-mono text-red-100/80">{hostId}</span> · 자동으로 계속 다시 시도하고 있어요
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="flex h-11 items-center justify-center gap-2 rounded-xl bg-white text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200 active:scale-[0.98]"
      >
        <RefreshCw className="h-4 w-4" /> 다시 연결
      </button>
    </div>
  );
}

/** 모바일 리모컨 UI: 영상 플레이어 없이 곡 추가 + 닉네임 + 대기열 */
export default function GuestView({ hostId }) {
  const { toasts, push } = useToasts();
  const [nickDraft, setNickDraft] = useState(readNick);
  const [nickname, setNickname] = useState(nickDraft);
  const { connState, failReason, mode, room, send, retry } = useGuestRoom({ hostId, nickname, onToast: push });

  // 입력 후 잠시 멈추면 닉네임 확정
  useEffect(() => {
    const t = setTimeout(() => {
      const v = nickDraft.trim().slice(0, 20);
      if (v && v !== nickname) {
        setNickname(v);
        try { localStorage.setItem(NICK_KEY, v); } catch { /* ignore */ }
      }
    }, 500);
    return () => clearTimeout(t);
  }, [nickDraft, nickname]);

  const connected = connState === 'connected';
  const offline = !connected; // 연결 중·재연결 중·실패 → 모든 입력과 버튼 비활성화
  const inviteUrl = `${window.location.origin}${window.location.pathname}?hostId=${encodeURIComponent(hostId)}`;

  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col gap-4 px-4 pb-24 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500">
            <Music className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-base font-bold leading-tight text-white">Jukebox Remote</h1>
            <p
              data-conn-state={connState}
              className={`flex items-center gap-1 text-xs ${
                connected ? 'text-emerald-400' : connState === 'failed' ? 'text-red-400' : 'text-amber-400'
              }`}
            >
              {connected ? (
                <Wifi className="h-3 w-3" />
              ) : connState === 'failed' ? (
                <WifiOff className="h-3 w-3" />
              ) : (
                <Loader2 className="h-3 w-3 animate-spin" />
              )}
              {statusLabel(connState, mode)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {room && (
            <span className="flex items-center gap-1 rounded-full bg-zinc-900 px-3 py-1 text-xs text-zinc-300 ring-1 ring-zinc-800">
              <Users className="h-3.5 w-3.5" /> {room.guestCount}명
            </span>
          )}
          <ShareButton url={inviteUrl} onToast={push} label="초대" disabled={offline} className="h-8 rounded-full px-3 text-xs" />
        </div>
      </header>

      <p className="-mt-2 px-1 text-xs text-zinc-500">
        방 코드 <span className="font-mono text-zinc-300">{hostId}</span>
        {connState === 'connecting' && ' · 호스트 화면의 방 코드와 같은지 확인하세요'}
      </p>

      <ConnectionNotice connState={connState} failReason={failReason} hostId={hostId} onRetry={retry} />

      <section className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
        <label className="flex items-center gap-3">
          <span className="shrink-0 text-sm text-zinc-400">닉네임</span>
          <input
            value={nickDraft}
            onChange={(e) => setNickDraft(e.target.value)}
            maxLength={20}
            disabled={offline}
            className="h-10 min-w-0 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-base text-zinc-100 outline-none focus:border-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          />
        </label>
        <AddSongForm
          disabled={offline}
          onAdd={(r) => send({ type: 'add', ...r })}
          onSearched={(r) => send({ type: 'search', ...r })}
        />
        {room?.limits && (
          <p
            className={`px-1 text-xs ${
              room.limits.myQueued >= room.limits.maxQueued ? 'text-amber-300' : 'text-zinc-500'
            }`}
          >
            대기 중인 내 신청 {room.limits.myQueued}/{room.limits.maxQueued}곡
            {room.limits.myQueued >= room.limits.maxQueued && ' · 내 곡이 재생되면 다시 신청할 수 있어요'}
          </p>
        )}
      </section>

      <section
        aria-disabled={offline}
        className={`rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition ${offline && room ? 'opacity-60' : ''}`}
      >
        <p className="mb-3 text-xs font-medium uppercase tracking-wider text-violet-400">
          {room?.isPlaying ? '▶ 지금 재생 중' : '현재 곡'}
        </p>
        <div className="mb-3 empty:hidden">
          <MyTurnBadge room={room} />
        </div>
        <PlayerControls
          current={room?.current}
          isPlaying={room?.isPlaying}
          nextCount={room?.queue.length ?? 0}
          onToggle={() => send({ type: 'toggle' })}
          onSkip={room?.skip?.canSkip ? () => send({ type: 'skip' }) : undefined}
          disabled={offline}
        />
        {room?.current && room.skip?.canSkip && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-violet-300">
            <SkipForward className="h-3.5 w-3.5" /> 내가 신청한 곡이라 바로 스킵할 수 있어요
          </p>
        )}
        {room?.current && room.skip && !room.skip.canSkip && (
          <button
            type="button"
            onClick={() => send({ type: 'skip' })}
            disabled={offline}
            aria-pressed={room.skip.voted}
            className={`mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40 ${
              room.skip.voted
                ? 'bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/50 hover:bg-amber-400/20'
                : 'bg-zinc-800 text-zinc-100 hover:bg-zinc-700'
            }`}
          >
            <Vote className="h-4 w-4" />
            스킵 투표 ({room.skip.votes}/{room.skip.needed})
            {room.skip.voted && <span className="text-xs font-normal text-amber-200/80">· 투표함 (다시 누르면 취소)</span>}
          </button>
        )}
      </section>

      <section aria-disabled={offline} className={`flex flex-col gap-3 transition ${offline && room ? 'opacity-60' : ''}`}>
        <h2 className="flex items-center gap-2 px-1 font-semibold text-zinc-100">
          <ListMusic className="h-4 w-4 text-violet-400" /> 대기열
          <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-xs tabular-nums text-zinc-400">
            {room?.queue.length ?? 0}
          </span>
          <span className="ml-auto text-xs font-normal text-zinc-500">
            {offline && room ? '연결이 끊기기 전 상태' : '≡ 를 끌어 순서 변경'}
          </span>
          {room?.searchUsage && <QuotaRing usage={room.searchUsage} />}
        </h2>
        {room ? (
          <QueueList
            items={room.queue}
            onReorder={(activeId, overId) => send({ type: 'reorder', activeId, overId })}
            onRemove={(id) => send({ type: 'remove', id })}
            canRemove={(item) => Boolean(item.mine)}
            disabled={offline}
          />
        ) : connState === 'failed' ? (
          // 무한 로딩 대신: 실패하면 스피너를 멈추고 안내만
          <p className="py-10 text-center text-sm text-zinc-500">호스트와 연결되면 대기열이 여기에 보여요</p>
        ) : (
          <div className="flex flex-col items-center gap-2 py-10 text-sm text-zinc-500">
            <Loader2 className="h-6 w-6 animate-spin text-zinc-600" />
            대기열을 불러오는 중…
          </div>
        )}
      </section>

      <Toasts toasts={toasts} />
    </div>
  );
}

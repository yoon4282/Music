import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { AlertTriangle, Check, Copy, Loader2, Maximize2, Users, X } from 'lucide-react';
import { copyText } from '../lib/clipboard.js';
import ShareButton from './ShareButton.jsx';

const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

export default function QrPanel({ joinUrl, roomCode, status, error, guests, onToast }) {
  const [copied, setCopied] = useState(false);
  const [big, setBig] = useState(false);

  const copy = async () => {
    if (!joinUrl) return;
    if (await copyText(joinUrl)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    // 레이아웃은 창 너비가 아니라 "이 패널의 너비"로 결정 (@container)
    // 좁으면 QR 위 / 설명·버튼 아래, 패널 내용 폭이 25rem(400px) 이상이면 나란히
    <section className="@container rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4">
      <div className="flex flex-col items-center gap-4 @[25rem]:flex-row @[25rem]:items-center">
      <button
        type="button"
        onClick={() => joinUrl && setBig(true)}
        aria-label="QR코드 크게 보기"
        className="group relative flex h-40 w-40 shrink-0 items-center justify-center rounded-xl bg-white p-2.5"
      >
        {joinUrl ? (
          <>
            {/* 오류정정 L = 모듈 수가 적어 화면 촬영으로도 잘 인식됨 */}
            <QRCodeSVG value={joinUrl} size={168} level="L" className="h-full w-full" />
            <span className="absolute bottom-1 right-1 rounded-md bg-zinc-900/80 p-1 text-white opacity-70 group-hover:opacity-100">
              <Maximize2 className="h-3.5 w-3.5" />
            </span>
          </>
        ) : (
          <Loader2 className="h-8 w-8 animate-spin text-zinc-400" />
        )}
      </button>

      {big && (
        <div
          role="dialog"
          onClick={() => setBig(false)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-zinc-950/95 p-6"
        >
          <div className="rounded-3xl bg-white p-6">
            <QRCodeSVG
              value={joinUrl}
              size={512}
              level="L"
              style={{ width: 'min(80vw, calc(100dvh - 220px))', height: 'auto' }}
            />
          </div>
          <p className="text-lg text-zinc-300">
            방 코드 <span className="font-mono font-semibold text-white">{roomCode}</span>
          </p>
          <button type="button" className="flex items-center gap-1 text-sm text-zinc-400">
            <X className="h-4 w-4" /> 닫기 (아무 곳이나 탭)
          </button>
        </div>
      )}

      <div className="flex w-full min-w-0 flex-1 flex-col gap-3 text-center @[25rem]:text-left">
        <div>
          <h2 className="whitespace-nowrap text-base font-semibold text-zinc-100">스마트폰으로 QR 스캔</h2>
          <p className="text-xs text-zinc-400">QR을 누르면 크게 볼 수 있어요</p>
          {roomCode && (
            <p className="mt-1 text-xs text-zinc-500">
              방 코드 <span className="font-mono text-zinc-200">{roomCode}</span>
            </p>
          )}
        </div>

        <div className="flex min-w-0 items-center justify-center gap-2 text-sm @[25rem]:justify-start">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              status === 'ready' ? 'bg-emerald-400' : status === 'error' ? 'bg-red-500' : 'animate-pulse bg-amber-400'
            }`}
          />
          <Users className="h-4 w-4 shrink-0 text-zinc-400" />
          <span className="shrink-0 whitespace-nowrap text-zinc-200">
            접속 <b className="tabular-nums">{guests.length}</b>명
          </span>
          {guests.length > 0 && (
            <span className="min-w-0 truncate text-xs text-zinc-500">
              ({guests.map((g) => g.nickname + (g.relay ? '·중계' : '')).join(', ')})
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={copy}
            disabled={!joinUrl}
            className="flex h-9 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-zinc-800 px-2 text-sm font-medium text-zinc-100 transition hover:bg-zinc-700 active:scale-95 disabled:opacity-40"
          >
            {copied ? <Check className="h-4 w-4 shrink-0 text-emerald-400" /> : <Copy className="h-4 w-4 shrink-0" />}
            {copied ? '복사됨!' : '링크 복사'}
          </button>
          <ShareButton url={joinUrl} onToast={onToast} label="카톡 공유" className="h-9 px-2 text-sm" />
        </div>

        {status === 'error' && <p className="text-xs text-red-400">시그널링 서버 연결 실패: {error}</p>}
        {isLocalHost && (
          <p className="flex gap-1.5 text-left text-xs text-amber-400/90">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              localhost로 열려 있어 휴대폰에서 접속할 수 없어요. 터미널의 <b>Network</b> 주소(예: http://192.168.x.x:5173)로 다시 열어주세요.
            </span>
          </p>
        )}
      </div>
      </div>
    </section>
  );
}

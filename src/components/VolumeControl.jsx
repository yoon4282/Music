import { Volume1, Volume2, VolumeX } from 'lucide-react';

/** 호스트용 볼륨 조절 (음소거 버튼 + 슬라이더). 태블릿 유튜브 플레이어엔 볼륨 조절이 없어서 직접 제공 */
export default function VolumeControl({ volume, muted, onChange, onToggleMute, disabled = false }) {
  const silent = muted || volume === 0;
  const Icon = silent ? VolumeX : volume < 50 ? Volume1 : Volume2;
  const shown = silent ? 0 : volume;
  return (
    <div className={`flex min-w-0 items-center gap-2 ${disabled ? 'opacity-40' : ''}`}>
      <button
        type="button"
        onClick={onToggleMute}
        disabled={disabled}
        aria-label={silent ? '음소거 해제' : '음소거'}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
      >
        <Icon className="h-5 w-5" />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={shown}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="볼륨"
        aria-valuetext={`${shown}%`}
        className="h-2 w-full min-w-0 cursor-pointer accent-violet-500 disabled:cursor-not-allowed md:max-w-56"
        style={{
          background: `linear-gradient(to right, #8b5cf6 ${shown}%, #3f3f46 ${shown}%)`,
          borderRadius: 9999,
          appearance: 'none',
        }}
      />
      <span className="w-9 shrink-0 text-right text-xs tabular-nums text-zinc-400">{shown}</span>
    </div>
  );
}

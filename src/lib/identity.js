import { randomId } from './id.js';

/**
 * 게스트 고유 ID
 * - localStorage에 저장 → 새로고침·재접속해도 같은 ID (같은 브라우저 = 같은 게스트)
 * - 호스트가 신청자 확인(삭제·스킵 권한)에 사용. 다른 게스트에게는 절대 전달하지 않음
 */
const KEY = 'jukebox:guest-id';

/** 호스트가 직접 추가한 곡의 신청자 값 */
export const HOST_REQUESTER = 'host';

export const isValidGuestId = (id) => typeof id === 'string' && /^g-[a-z0-9]{16}$/.test(id);

let cached = null;

export function getGuestId() {
  if (cached) return cached;
  try {
    const saved = localStorage.getItem(KEY);
    if (isValidGuestId(saved)) return (cached = saved);
  } catch { /* 저장소 차단 시 이번 세션 동안만 유지 */ }
  cached = `g-${randomId(16)}`;
  try { localStorage.setItem(KEY, cached); } catch { /* ignore */ }
  return cached;
}

/**
 * 재생 위치 저장/복구 — 호스트를 새로고침해도 듣던 곳부터 이어서 재생
 * 곡 id와 함께 저장하므로, 저장된 위치는 같은 곡일 때만 쓰임
 */
const KEY = 'jukebox:host-position';
export const SAVE_INTERVAL = 5000;

export function savePosition(itemId, seconds) {
  try {
    if (!itemId || !(seconds >= 0)) return;
    localStorage.setItem(KEY, JSON.stringify({ itemId, t: Math.floor(seconds), at: Date.now() }));
  } catch { /* ignore */ }
}

/** 저장된 위치 (현재 곡과 같을 때만, 아니면 0) */
export function loadPosition(currentItemId) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && currentItemId && saved.itemId === currentItemId && saved.t > 0) return saved.t;
  } catch { /* ignore */ }
  return 0;
}

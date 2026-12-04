/**
 * 대기열 규칙 — 설정값은 여기 한 곳에서만 관리
 * (나중에 호스트 설정 UI를 만들면 이 객체를 상태로 옮겨 checkAdd에 rules로 넘기면 됨)
 */
export const QUEUE_RULES = {
  /** 게스트 1명이 대기열(재생 중인 곡 제외)에 올려 둘 수 있는 최대 곡 수. 호스트는 제한 없음 */
  maxQueuedPerGuest: 5,
  /** 재생 중이거나 대기 중인 곡과 같은 영상(videoId)은 추가 거부 */
  blockDuplicates: true,
};

/**
 * 곡 추가 가능 여부 (호스트가 판단)
 * @param state   { current, queue }
 * @param pending 제목을 불러오는 중이라 아직 대기열에 안 들어간 추가 요청들 [{ videoId, requesterId }]
 * @param videoId 링크·단축 링크·검색 결과 모두 parseYouTubeId로 얻은 11자리 ID
 * @param actor   { isHost, guestId }
 * @returns { ok: true } | { ok: false, code: 'duplicate' | 'limit' | 'no-id', message }
 */
export function checkAdd({ state, pending = [], videoId, actor, rules = QUEUE_RULES }) {
  if (rules.blockDuplicates) {
    if (state.current?.videoId === videoId) {
      return { ok: false, code: 'duplicate', message: '이미 예약된 곡이에요 (지금 재생 중)' };
    }
    const idx = state.queue.findIndex((it) => it.videoId === videoId);
    if (idx >= 0) {
      return { ok: false, code: 'duplicate', message: `이미 예약된 곡이에요 (${idx + 1}번째)` };
    }
    const pIdx = pending.findIndex((p) => p.videoId === videoId);
    if (pIdx >= 0) {
      return { ok: false, code: 'duplicate', message: `이미 예약된 곡이에요 (${state.queue.length + pIdx + 1}번째)` };
    }
  }

  if (!actor.isHost) {
    if (!actor.guestId) {
      return { ok: false, code: 'no-id', message: '앱이 업데이트되었어요. 페이지를 새로고침한 뒤 다시 추가해 주세요.' };
    }
    const mine =
      state.queue.filter((it) => it.requesterId === actor.guestId).length +
      pending.filter((p) => p.requesterId === actor.guestId).length;
    if (mine >= rules.maxQueuedPerGuest) {
      return {
        ok: false,
        code: 'limit',
        message: `대기 중인 곡은 ${rules.maxQueuedPerGuest}곡까지 신청할 수 있어요`,
      };
    }
  }
  return { ok: true };
}

/** 게스트 화면 표시용: 대기열에 올라가 있는 내 곡 수 */
export function countQueuedBy(queue, guestId) {
  return guestId ? queue.filter((it) => it.requesterId === guestId).length : 0;
}

/**
 * 삭제·스킵 권한 규칙 (호스트가 메시지를 처리할 때 사용 — 화면은 참고용일 뿐)
 * actor = { isHost: boolean, guestId: string | null }
 */

/** 호스트는 모든 곡, 게스트는 본인이 신청한 곡만 삭제 가능 */
export function canRemove(item, actor) {
  if (!item) return false;
  if (actor.isHost) return true;
  return Boolean(actor.guestId) && item.requesterId === actor.guestId;
}

/** 호스트, 또는 지금 재생 중인 곡의 신청자는 바로 스킵 가능 */
export function canSkipDirectly(current, actor) {
  if (!current) return false;
  if (actor.isHost) return true;
  return Boolean(actor.guestId) && current.requesterId === actor.guestId;
}

/** 과반수: 게스트 n명 중 floor(n/2)+1명 */
export function neededVotes(guestCount) {
  return Math.floor(Math.max(guestCount, 1) / 2) + 1;
}

/**
 * 유효한 투표자: 현재 곡에 대한 투표 중 지금 접속해 있는 게스트만
 * votes = { itemId, voters: string[] }
 */
export function effectiveVoters(votes, currentId, connectedGuestIds) {
  if (!currentId || votes?.itemId !== currentId) return [];
  return votes.voters.filter((id) => connectedGuestIds.has(id));
}

/** 투표 토글 (이미 투표했으면 취소) → 새 votes 객체와 투표 여부 반환 */
export function toggleVote(votes, currentId, guestId) {
  const voters = votes?.itemId === currentId ? votes.voters : [];
  const voted = voters.includes(guestId);
  return {
    votes: { itemId: currentId, voters: voted ? voters.filter((v) => v !== guestId) : [...voters, guestId] },
    voted: !voted,
  };
}

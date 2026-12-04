/**
 * 받침에 따라 을/를 고르기
 * - 제목 끝의 괄호·따옴표·기호는 건너뛰고 마지막 글자로 판단 (예: "아이유 - 밤편지 (Live)" → 괄호를 건너뛰어 "Live"의 e로 판단)
 * - 한글·숫자는 정확히, 영어 등 판단이 어려우면 "을(를)"
 */
const DIGIT_HAS_BATCHIM = { 0: true, 1: true, 2: false, 3: true, 4: false, 5: false, 6: true, 7: true, 8: true, 9: false };

export function eulReul(word) {
  const text = String(word || '').replace(/[\s)\]}>"'”’」』】〉》.,!?~…·\-_]+$/u, '');
  const ch = text.slice(-1);
  if (!ch) return '을(를)';
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? '을' : '를';
  if (/[0-9]/.test(ch)) return DIGIT_HAS_BATCHIM[ch] ? '을' : '를';
  return '을(를)';
}

/** 토스트에 넣기 좋게 긴 제목 줄이기 */
export function shortTitle(title, max = 40) {
  const t = String(title || '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

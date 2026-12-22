/**
 * 이름으로 찾는 칸(명령 찾기 · 스튜디오 팔레트 · 문서 갤러리)이 함께 쓰는 글자 맞추기.
 * 한글은 음절이 완성돼야 글자가 같아져, 그대로 견주면 입력하는 도중(`명려`)에 결과가 사라졌다 나타난다 — 자모로 풀어서도 견준다.
 */

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅗㅏ', 'ㅗㅐ', 'ㅗㅣ', 'ㅛ', 'ㅜ', 'ㅜㅓ', 'ㅜㅔ', 'ㅜㅣ', 'ㅠ', 'ㅡ', 'ㅡㅣ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄱㅅ', 'ㄴ', 'ㄴㅈ', 'ㄴㅎ', 'ㄷ', 'ㄹ', 'ㄹㄱ', 'ㄹㅁ', 'ㄹㅂ', 'ㄹㅅ', 'ㄹㅌ', 'ㄹㅍ', 'ㄹㅎ', 'ㅁ', 'ㅂ', 'ㅂㅅ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
/** 홀로 친 겹자모 → 낱자(두벌식은 `ㄱ`+`ㅅ` 을 `ㄳ` 한 글자로 묶는다). */
const COMPOUND: Readonly<Record<string, string>> = {
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
  ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ',
};

const SYLLABLE_FIRST = 0xac00;
const SYLLABLE_LAST = 0xd7a3;
const HANGUL = /[ㄱ-ㅎㅏ-ㅣ가-힣]/;
const ONLY_CONSONANTS = /^[ㄱ-ㅎ]+$/;

/** 검색용 글자 — 합쳐 쓴 한글(NFC)·대소문자·앞뒤 공백을 맞춘다. */
export function searchKey(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase().trim();
}

function mapSyllables(text: string, syllable: (cho: number, jung: number, jong: number) => string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < SYLLABLE_FIRST || code > SYLLABLE_LAST) { out += COMPOUND[ch] ?? ch; continue; }
    const at = code - SYLLABLE_FIRST;
    out += syllable(Math.floor(at / 588), Math.floor((at % 588) / 28), at % 28);
  }
  return out;
}

/** 음절을 친 순서의 낱자로 푼다(`관` → `ㄱㅗㅏㄴ`). 한글이 아닌 글자는 그대로다. */
export function toJamo(text: string): string {
  return mapSyllables(text, (cho, jung, jong) => `${CHO[cho] ?? ''}${JUNG[jung] ?? ''}${JONG[jong] ?? ''}`);
}

/** 음절을 첫소리만 남긴다(`명령 찾기` → `ㅁㄹ ㅊㄱ`). */
export function toInitials(text: string): string {
  return mapSyllables(text, (cho) => CHO[cho] ?? '');
}

/** 어디에 맞았나 — 0 낱말 첫머리 · 1 안쪽 · 2 안 맞음. 두 값 모두 `searchKey` 로 접은 글자다. */
export type MatchRank = 0 | 1 | 2;

function rankIn(text: string, needle: string): MatchRank {
  if (text.startsWith(needle) || text.includes(` ${needle}`)) return 0;
  return text.includes(needle) ? 1 : 2;
}

const withoutSpaces = (text: string): string => text.replace(/\s+/g, '');

/** 글자 그대로 → 자모로 풀어서 → 한글은 띄어쓰기를 빼고도(`명령찾기`). 가장 좋은 자리를 돌려준다. */
export function matchRank(text: string, needle: string): MatchRank {
  if (needle === '') return 0;
  const plain = rankIn(text, needle);
  if (plain === 0 || !HANGUL.test(needle)) return plain;
  const jamo = toJamo(text);
  const typed = toJamo(needle);
  const spaced = rankIn(jamo, typed);
  if (spaced < 2 || plain < 2) return Math.min(spaced, plain) as MatchRank;
  return withoutSpaces(jamo).includes(withoutSpaces(typed)) ? 1 : 2;
}

/** 첫소리만 친 검색(`ㅁㄹ`). 첫소리는 어디에나 걸리므로 **이름에만** 견준다. */
export function initialsRank(name: string, needle: string): MatchRank {
  if (!ONLY_CONSONANTS.test(needle)) return 2;
  const typed = toJamo(needle);
  const initials = toInitials(name);
  const spaced = rankIn(initials, typed);
  return spaced < 2 ? spaced : withoutSpaces(initials).includes(typed) ? 1 : 2;
}

use std::slice;

// §5.26 (L) ② — 되찾기 낱말 찾기. 한 줄('\n' 사이)에 낱말이 모두 들면 그 줄의 [start,end) 를 낸다.
// 낱말은 호스트가 ASCII 소문자로 접어 넘긴다. 영문만 대소문자를 무시하고 그 밖의 바이트는 그대로 견준다(UTF-8 다바이트는 0x80 이상이라 접히지 않는다).

#[inline]
fn fold(b: u8) -> u8 { b.to_ascii_lowercase() }

fn find_folded(hay: &[u8], from: usize, to: usize, needle: &[u8]) -> Option<usize> {
    let n = needle.len();
    if n == 0 || to < from || to - from < n { return None; }
    let first = needle[0];
    let alt = first.to_ascii_uppercase();
    let last = to - n;
    let mut i = from;
    while i <= last {
        let b = hay[i];
        if (b == first || b == alt) && hay[i + 1..i + n].iter().zip(&needle[1..]).all(|(&h, &t)| fold(h) == t) {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// `terms`: 접은 낱말을 이어 붙인 바이트, `term_ends[k]`: k 번째 낱말의 끝(배타). `out`: (start,end) u32 쌍 `cap` 개.
/// 반환: 맞은 줄의 총수. `cap` 을 넘으면 **마지막** `cap` 줄만 오름차순으로 남는다(호스트는 최신부터 훑는다).
#[no_mangle]
pub unsafe extern "C" fn recall_scan(
    hay: *const u8, hay_len: usize, terms: *const u8, term_ends: *const u32, term_count: usize, out: *mut u32, cap: usize,
) -> u32 {
    if term_count == 0 || hay_len == 0 { return 0; }
    let hay = slice::from_raw_parts(hay, hay_len);
    let ends = slice::from_raw_parts(term_ends, term_count);
    let total_len = ends[term_count - 1] as usize;
    let bytes = slice::from_raw_parts(terms, total_len);
    let mut list: Vec<&[u8]> = Vec::with_capacity(term_count);
    let mut start = 0usize;
    for &e in ends {
        let e = e as usize;
        if e <= start || e > total_len { return 0; }
        list.push(&bytes[start..e]);
        start = e;
    }
    // 가장 긴 낱말을 닻으로 — 덜 자주 맞아 줄 되짚기가 준다.
    let anchor = (0..list.len()).max_by_key(|&k| list[k].len()).unwrap_or(0);
    let out = if cap > 0 { slice::from_raw_parts_mut(out, cap * 2) } else { &mut [][..] };
    let mut total: usize = 0;
    let mut pos = 0usize;
    while pos < hay_len {
        let Some(at) = find_folded(hay, pos, hay_len, list[anchor]) else { break };
        let line_start = hay[pos..at].iter().rposition(|&b| b == b'\n').map_or(pos, |p| pos + p + 1);
        let tail = at + list[anchor].len();
        let line_end = hay[tail..].iter().position(|&b| b == b'\n').map_or(hay_len, |p| tail + p);
        let all = list.iter().enumerate().all(|(k, t)| k == anchor || find_folded(hay, line_start, line_end, t).is_some());
        if all {
            if cap > 0 {
                let slot = total % cap;
                out[slot * 2] = line_start as u32;
                out[slot * 2 + 1] = line_end as u32;
            }
            total += 1;
        }
        pos = line_end + 1;
    }
    // 고리를 오름차순으로 편다.
    if cap > 0 && total > cap {
        let shift = total % cap;
        out.rotate_left(shift * 2);
    }
    total.min(u32::MAX as usize) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(hay: &str, terms: &[&str], cap: usize) -> (u32, Vec<(u32, u32)>) {
        let mut joined = Vec::new();
        let mut ends = Vec::new();
        for t in terms { joined.extend(t.as_bytes()); ends.push(joined.len() as u32); }
        let mut out = vec![0u32; cap * 2];
        let n = unsafe { recall_scan(hay.as_ptr(), hay.len(), joined.as_ptr(), ends.as_ptr(), ends.len(), out.as_mut_ptr(), cap) };
        let kept = (n as usize).min(cap);
        (n, (0..kept).map(|i| (out[i * 2], out[i * 2 + 1])).collect())
    }

    #[test]
    fn matches_all_terms_case_folded() {
        let hay = "alpha Beta\nbeta only\nBETA ALPHA 한글\n";
        let (n, hits) = run(hay, &["alpha", "beta"], 8);
        assert_eq!(n, 2);
        assert_eq!(hits, vec![(0, 10), (21, 38)]);
    }

    #[test]
    fn ring_keeps_latest() {
        let hay = "x\nx\nx\nx\nx";
        let (n, hits) = run(hay, &["x"], 2);
        assert_eq!(n, 5);
        assert_eq!(hits, vec![(6, 7), (8, 9)]);
    }
}

/**
 * §4 (상태바 모델 칸 ⑦) — 설치된 엔진에 모델 목록을 묻는 순수 판정부. spawn 은 `modelRegistryService` 몫이다.
 * 근거: 공개 Agent SDK 문서의 `supportedModels()`·`SDKControlInitializeResponse.models`(code.claude.com/docs/en/agent-sdk/typescript).
 * 같은 `initialize` 제어 요청을 stdin 으로 보낸다 — 실행본 문자열을 뜯거나 문서 밖 엔드포인트를 부르지 않는다.
 */

/**
 * 프롬프트 없이 띄우므로 토큰을 쓰지 않는다.
 * `--setting-sources ''`·`--strict-mcp-config` 를 빼면 사용자 훅과 MCP 서버가 함께 떠서, 확인할 때마다 지도에 유령 세션이 생긴다.
 */
export const CLI_MODEL_LIST_ARGS: readonly string[] = [
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--setting-sources', '',
  '--strict-mcp-config',
  '--no-session-persistence',
];

const REQUEST_ID = 'vibisual-model-list';

/** stdin 에 쓸 한 줄(개행 포함). */
export const CLI_MODEL_LIST_REQUEST = `${JSON.stringify({
  type: 'control_request',
  request_id: REQUEST_ID,
  request: { subtype: 'initialize' },
})}\n`;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * 엔진 stdout → 모델 ID 원문 목록(등장 순, 중복 없음). `null` = 아직(또는 끝내) 답이 없음 — 부르는 쪽은 앞서 받은 목록을 지킨다.
 * 항목마다 `resolvedModel`(별칭이 지금 가리키는 풀ID)을, 없는 옛 판이면 `value` 를 낸다. 모델 ID 인지 거르는 것은 `normalizeObservedModelId` 다.
 */
export function parseCliModelList(stdout: string): string[] | null {
  for (const line of stdout.split('\n')) {
    if (!line.includes('"control_response"')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue; // 아직 덜 온 줄
    }
    const message = asRecord(parsed);
    const response = asRecord(message?.response);
    if (message?.type !== 'control_response' || response?.request_id !== REQUEST_ID || response.subtype !== 'success') continue;
    const models = asRecord(response.response)?.models;
    if (!Array.isArray(models)) return null;
    const ids = new Set<string>();
    for (const item of models) {
      const model = asRecord(item);
      const id = model?.resolvedModel ?? model?.value;
      if (typeof id === 'string' && id.length > 0) ids.add(id);
    }
    return [...ids];
  }
  return null;
}

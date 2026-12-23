import { inject, type DispatchFunc, type InjectOptions, type Response } from 'light-my-request';

/**
 * §3.7 — main 에서 in-process Express 를 부르는 유일한 길. `await inject(app, options)` 로 바꾸지 마라 — 처리기는 끝났는데 응답만 거부된다.
 * 그 형태는 다음 틱에 스스로 출발하고 결과는 `then` 으로 따로 청한다. 본문 없는 요청은 처리기가 출발 안에서 동기로 끝나므로, 처리기의
 * `webContents.send` 가 마이크로태스크를 돌리면 `then` 이 먼저 불려 "already been invoked" 가 난다. 콜백 형태에는 그 틈이 없다.
 */
export function dispatchInProcess(target: DispatchFunc, options: InjectOptions): Promise<Response> {
  return new Promise((resolve, reject) => {
    inject(target, options, (err, response) => {
      if (response) resolve(response);
      else reject(err ?? new Error('in-process dispatch ended without a response'));
    });
  });
}

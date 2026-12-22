/**
 * §3.7 「훅 입구는 워커 스레드에서」 — 입구 워커의 진입점(`ingressHost.ts` 가 `?nodeWorker` 로 띄운다).
 * child 프로세스가 아니라 같은 프로세스의 스레드다 — 메인이 죽으면 같이 죽는다.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { createIngressServer, type IngressChannel } from './ingressServer';
import type { IngressWorkerConfig, MainToWorker } from './protocol';

const port = parentPort;
if (port) {
  const config = workerData as IngressWorkerConfig;
  const channel: IngressChannel = {
    post: (msg) => port.postMessage(msg),
    onMessage: (handler) => { port.on('message', (msg: MainToWorker) => handler(msg)); },
  };
  const ingress = createIngressServer(config, channel);
  ingress.listen(config.preferredPort).then(
    (bound) => channel.post({ type: 'listening', port: bound }),
    (err: NodeJS.ErrnoException) => channel.post({ type: 'listen-failed', code: err.code ?? '', message: err.message }),
  );
}

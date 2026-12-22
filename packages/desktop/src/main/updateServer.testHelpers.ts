import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpGet } from './updateDownload';

/** 시험은 평문 로컬 서버만 쓴다. 앱의 기본값(`https.get`)은 http 주소를 거절한다. */
export const plainGet: HttpGet = (url, options, onResponse) => {
  if (url.hostname !== '127.0.0.1') throw new Error(`test must stay on loopback: ${url.href}`);
  return http.get(url, options, onResponse);
};

export interface LocalServer {
  base: string;
  /** 들어온 요청 경로(순서대로). */
  hits: string[];
  /** 아직 열려 있는 연결 수 — 실패한 받기가 소켓을 남기지 않는지 본다. */
  openSockets: () => Promise<number>;
  close: () => Promise<void>;
}

export async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, base: string) => void,
): Promise<LocalServer> {
  const hits: string[] = [];
  let base = '';
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    handler(req, res, base);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    hits,
    openSockets: () => new Promise((resolve, reject) => {
      server.getConnections((err, count) => (err ? reject(err) : resolve(count)));
    }),
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

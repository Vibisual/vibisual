/**
 * 경로 시험용 서버 프로세스의 본체 — `isolatedServer.testHelpers.ts` 가 울타리(`sandboxGuard`)와 함께 자식으로 띄운다.
 * 데스크톱 main 이 하는 일 가운데 경로 호출에 필요한 것만 한다: 코어를 띄우고, 임시 포트로 듣고, 끌 때 같은 순서로 저장을 마무리한다.
 */
import type { AddressInfo } from 'node:net';
import type { GraphSnapshot } from '@vibisual/shared';

export type HostRequest = { id: number; op: 'snapshot' | 'flush' | 'shutdown' };
export interface DiskState { asyncWrites: boolean; unsaved: number }
export type HostReply =
  | { type: 'ready'; port: number }
  | { type: 'boot-failed'; error: string }
  | { type: 'reply'; id: number; snapshot?: GraphSnapshot; disk?: DiskState; error?: string };

const send = (reply: HostReply): void => { process.send?.(reply); };

async function main(): Promise<void> {
  const core = await import('../index.js');
  const { graphManager } = await import('../services/projectGraphManager.js');
  // 화면이 없다 — 받을 곳을 달아 두지 않으면 방송마다 경고가 쌓여 진짜 로그를 가린다.
  core.setBroadcastSink(() => undefined);
  const { app } = await core.runServer();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const flush = (): void => {
    core.flushPendingCheckpointSave();
    core.flushPendingStreamWrites();
    core.flushPendingDiskWritesSync();
  };
  const shutdown = async (): Promise<void> => {
    server.closeAllConnections();
    server.close();
    await core.subAgentManager.shutdownAllPersistentChildren();
    await core.stopAllPlays();
    core.closeStaticHost();
    core.unloadAllLocalModels();
    flush();
    core.shutdownDiskWriteQueue();
  };

  process.on('message', (message: HostRequest) => {
    void (async () => {
      if (message.op === 'snapshot') {
        send({ type: 'reply', id: message.id, snapshot: graphManager.getSnapshot() });
        return;
      }
      if (message.op === 'flush') {
        flush();
        const { enabled, unsaved } = core.getDiskWriteQueueStats();
        send({ type: 'reply', id: message.id, disk: { asyncWrites: enabled, unsaved } });
        return;
      }
      await shutdown();
      // 주기 작업(setInterval)이 살아 있어 스스로는 끝나지 않는다. 답이 나간 뒤에 내려간다.
      process.send?.({ type: 'reply', id: message.id } satisfies HostReply, () => process.exit(0));
    })().catch((err: unknown) => {
      send({ type: 'reply', id: message.id, error: err instanceof Error ? err.stack ?? err.message : String(err) });
    });
  });

  send({ type: 'ready', port: (server.address() as AddressInfo).port });
}

// 시험 프로세스가 먼저 죽으면(중단·크래시) 따라 내려간다 — 남으면 임시 폴더를 쥔 서버가 하나씩 쌓인다.
process.on('disconnect', () => process.exit(1));
main().catch((err: unknown) => {
  process.send?.({ type: 'boot-failed', error: err instanceof Error ? err.stack ?? err.message : String(err) } satisfies HostReply, () => process.exit(1));
});

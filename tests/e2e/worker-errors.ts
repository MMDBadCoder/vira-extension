import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function watchWorkerErrors(profile: string, report: (entry: string) => void) {
  const [port, endpoint] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
  const urls = new Map<string, string>();
  let commandId = 0;

  function send(method: string, params = {}, sessionId?: string) {
    socket.send(JSON.stringify({ id: ++commandId, method, params, sessionId }));
    return commandId;
  }

  socket.addEventListener('message', ({ data }) => {
    const event = JSON.parse(data);
    if (event.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = event.params;
      urls.set(sessionId, targetInfo.url);
      send('Runtime.enable', {}, sessionId);
    } else if (event.method === 'Target.detachedFromTarget') {
      urls.delete(event.params.sessionId);
    } else if (event.method === 'Runtime.exceptionThrown') {
      const url = urls.get(event.sessionId);
      if (!url?.startsWith('chrome-extension://')) return;
      const details = event.params.exceptionDetails;
      report(`[worker uncaught] ${url} ${details.exception?.description ?? details.text}`);
    }
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const signal = AbortSignal.timeout(5_000);
      signal.addEventListener('abort', () => reject(new Error('Timed out connecting worker diagnostics')), { once: true });
      socket.addEventListener('error', () => reject(new Error('Could not connect worker diagnostics')), { once: true });
      socket.addEventListener('open', () => {
        const id = send('Target.setAutoAttach', {
          autoAttach: true,
          waitForDebuggerOnStart: false,
          flatten: true,
          filter: [{ type: 'service_worker' }, { exclude: true }],
        });
        socket.addEventListener('message', ({ data }) => {
          const response = JSON.parse(data);
          if (response.id !== id) return;
          if (response.error) reject(new Error(response.error.message));
          else resolve();
        }, { signal });
      }, { once: true });
    });
    return () => socket.close();
  } catch (error) {
    socket.close();
    throw error;
  }
}

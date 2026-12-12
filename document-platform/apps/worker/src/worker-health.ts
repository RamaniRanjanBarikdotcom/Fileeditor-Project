import { createServer } from 'node:http';

export function startWorkerHealth(isReady: () => Promise<boolean>) {
  const port = Number(process.env.WORKER_HEALTH_PORT);
  if (!port) return;
  return createServer(async (request, response) => {
    if (request.method !== 'GET' || !['/health/live', '/health/ready'].includes(request.url ?? '')) {
      response.writeHead(404).end();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ready = request.url === '/health/live' || await Promise.race([
      isReady().catch(() => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 1000); }),
    ]);
    clearTimeout(timer);
    response.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' })
      .end(JSON.stringify({ status: ready ? 'ok' : 'unavailable' }));
  }).listen(port, process.env.WORKER_HEALTH_HOST || '127.0.0.1');
}

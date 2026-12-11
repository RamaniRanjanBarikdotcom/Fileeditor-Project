import { readFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';

const routes = {
  web: [[5173, 'web']],
  data: [[5432, 'postgres'], [6379, 'redis'], [9000, 'minio'], [9001, 'minio'], [3310, 'clamav']],
};
const profile = process.argv[2];
if (!Object.hasOwn(routes, profile)) throw new Error('Unknown local relay profile.');

const defaultRoute = readFileSync('/proc/net/route', 'utf8').split('\n')
  .map((line) => line.trim().split(/\s+/))
  .find(([, destination]) => destination === '00000000');
const host = networkInterfaces()[defaultRoute?.[0]]?.find(({ family }) => family === 'IPv4')?.address;
if (!host) throw new Error('The relay needs a host-access network.');

for (const [port, target] of routes[profile]) {
  const server = createServer({ allowHalfOpen: true }, (client) => {
    const upstream = createConnection({ host: target, port, allowHalfOpen: true });
    const timer = setTimeout(() => upstream.destroy(), 5_000);
    timer.unref();
    upstream.once('connect', () => clearTimeout(timer));
    upstream.once('close', () => {
      clearTimeout(timer);
      client.destroy();
    });
    client.once('close', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.pipe(upstream).pipe(client);
  });
  server.maxConnections = 256;
  server.listen(port, host);
}

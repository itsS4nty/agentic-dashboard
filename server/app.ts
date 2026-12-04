/**
 * Builds the Fastify application on top of an already created platform:
 * API, static console with SPA fallback and errors shaped as { error }.
 * Kept apart from index.ts so it can be tested with `app.inject()` without opening a port.
 */
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PlatformApi } from '../platform/contracts.ts';
import { registerRoutes } from './routes.ts';

export interface BuiltServer {
  app: FastifyInstance;
  /** Folder of the built console. */
  consoleDir: string;
  /** false if `console/dist/index.html` is missing (`npm run build` has not been run). */
  consoleBuilt: boolean;
}

const NO_BUILD_TEXT = [
  'Agent console',
  '',
  'The API is running, but the console has not been built.',
  '',
  '  npm run build    builds the console; then start again with: npm start',
  '  npm run demo     does both in one go',
  '',
  'For development: npm run dev:console (http://localhost:5173, proxying to this API).',
  '',
].join('\n');

export async function buildServer(platform: PlatformApi): Promise<BuiltServer> {
  const app = Fastify({ logger: false });
  const consoleDir = join(platform.rootDir, 'console', 'dist');
  const consoleBuilt = existsSync(join(consoleDir, 'index.html'));

  app.setErrorHandler((error: FastifyError, _request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    let message = error.message || 'Internal error';
    if (error.code?.startsWith('FST_ERR_CTP')) message = `Invalid request body: ${message}`;
    if (status >= 500) console.error('[server] Unhandled error:', error);
    return reply.code(status).send({ error: message });
  });

  registerRoutes(app, platform);

  if (consoleBuilt) {
    await app.register(fastifyStatic, { root: consoleDir, prefix: '/' });
  } else {
    app.get('/', async (_request, reply) => reply.type('text/plain; charset=utf-8').send(NO_BUILD_TEXT));
  }

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (path === '/api' || path.startsWith('/api/')) {
      return reply.code(404).send({ error: `Route not found: ${request.method} ${path}` });
    }
    const isPageRequest = request.method === 'GET' || request.method === 'HEAD';
    if (consoleBuilt && isPageRequest && !/\.[a-z0-9]+$/i.test(path)) {
      // SPA fallback: any path without an extension returns the console.
      return reply.type('text/html; charset=utf-8').sendFile('index.html');
    }
    if (!consoleBuilt && isPageRequest) {
      return reply.code(404).type('text/plain; charset=utf-8').send(NO_BUILD_TEXT);
    }
    return reply.code(404).send({ error: `Route not found: ${request.method} ${path}` });
  });

  return { app, consoleDir, consoleBuilt };
}

/**
 * Entry point: `npm start` (tsx server/index.ts).
 * Creates the platform, registers the projects, starts Fastify and shuts down cleanly on Ctrl+C.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlatformApi } from '../platform/contracts.ts';
import { createPlatform } from '../platform/index.ts';
import { allProjects } from '../projects/index.ts';
import { buildServer } from './app.ts';

const DEFAULT_PORT = 4000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));

function readPort(): number {
  const port = Number(process.env.PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

async function main(): Promise<void> {
  let platform: PlatformApi | undefined;
  try {
    platform = await createPlatform({ rootDir, dataDir: process.env.DATA_DIR || undefined });
    for (const project of allProjects) await platform.projects.register(project);

    const { app, consoleBuilt } = await buildServer(platform);
    // PORT and HOST are read after createPlatform, which is what loads the .env.
    const port = readPort();
    const host = process.env.HOST || 'localhost';
    await app.listen({ port, host });

    const url = `http://localhost:${port}`;
    const { llm } = platform;
    console.log('');
    console.log(`  Agent console at ${url}`);
    console.log(`  AI provider: ${llm.label} (${llm.provider})`);
    console.log(`  Models: reasoning → ${llm.modelFor('reasoning')} · fast → ${llm.modelFor('fast')}`);
    console.log(`  Projects: ${platform.projects.list().map((p) => p.id).join(', ') || 'none'}`);
    if (!consoleBuilt) {
      console.log('  Warning: the console has not been built. Run `npm run build` (or `npm run demo`).');
    }
    console.log('  Ctrl+C to stop.');
    console.log('');

    let closing = false;
    const shutdown = async (signal: string) => {
      if (closing) {
        console.log('  Forced shutdown.');
        process.exit(1);
      }
      closing = true;
      console.log(`\n  ${signal} received: closing the server and saving state…`);
      const timer = setTimeout(() => {
        console.error('  Shutdown is taking too long; exiting without waiting.');
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);
      timer.unref();
      try {
        await app.close();
        await platform?.shutdown();
        process.exit(0);
      } catch (error) {
        console.error('  Error while closing:', error);
        process.exit(1);
      }
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === 'EADDRINUSE') {
      console.error(`\n  Port ${readPort()} is in use. Try another one: PORT=${readPort() + 1} npm start\n`);
    } else {
      console.error('\n  Could not start the demo:', err.message ?? err, '\n');
      if (err.stack) console.error(err.stack);
    }
    await platform?.shutdown().catch(() => {});
    process.exit(1);
  }
}

await main();

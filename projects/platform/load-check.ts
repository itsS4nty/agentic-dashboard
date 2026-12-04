/**
 * Loads a generated project's index.ts in a separate process and prints its tools.
 * Usage: node --import tsx projects/platform/load-check.ts <path/to/index.ts>
 */
import { pathToFileURL } from 'node:url';

const file = process.argv[2];
const mod = await import(pathToFileURL(file).href);
const project = mod.default ?? Object.values(mod)[0];
if (!project?.id || !Array.isArray(project.tools)) throw new Error('The index.ts does not export a ProjectModule.');
console.log(
  JSON.stringify({
    id: project.id,
    tools: project.tools.map((t: any) => ({ name: t.name, risk: t.risk, description: t.description, hasHandler: typeof t.handler === 'function', schema: t.inputSchema?.type })),
  }),
);

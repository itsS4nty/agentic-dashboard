import type { ProjectModule } from '../platform/contracts.ts';
import { devicesProject } from './devices/index.ts';
import { bugsProject } from './bugs/index.ts';
import { invoicesProject } from './invoices/index.ts';
import { supportProject } from './support/index.ts';
import { platformProject } from './platform/index.ts';

/** Registration order. Adding a new project means adding it here. */
export const allProjects: ProjectModule[] = [devicesProject, bugsProject, invoicesProject, supportProject, platformProject];

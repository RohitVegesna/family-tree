import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

copyFileSync(join('node_modules', 'vis-network', 'standalone', 'umd', 'vis-network.min.js'), join('public', 'vis-network.min.js'));

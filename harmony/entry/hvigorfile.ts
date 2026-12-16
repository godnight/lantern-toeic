import { hapTasks } from '@ohos/hvigor-ohos-plugin';
import { getNode } from '@ohos/hvigor';
const { registerFormalIconTask } = require('../scripts/formal-icon.cjs');
registerFormalIconTask(getNode(__filename), require('node:path').resolve(__dirname, '..'));

export default { system: hapTasks, plugins: [] };

import { appTasks } from '@ohos/hvigor-ohos-plugin';
const { verifyBuildCapabilities } = require('./scripts/build-capabilities.cjs');
verifyBuildCapabilities(__dirname);

export default { system: appTasks, plugins: [] };

'use strict';
const FORMAL_NATIVE_CAPABILITIES_SOURCE = '// Generated formal Harmony capability. Do not enable from stored settings.\nexport const ONLINE_LEARNING_ASSISTANT_ENABLED: boolean = false;\n';
const NATIVE_CAPABILITIES_PATH = 'entry/src/main/ets/build/BuildCapabilities.ets';

// Run from Hvigor before tasks: a resources-only overlay must never produce a
// formal app with the private native assistant still enabled.
function verifyBuildCapabilities(projectRoot) {
  const fs = require('node:fs');
  const path = require('node:path');
  const manifestPath = path.join(projectRoot, 'entry/src/main/resources/rawfile/web/bundle-manifest.json');
  if (!fs.existsSync(manifestPath)) return {channel:'no-web-input'};
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!['public-release', 'theme-device-qa', 'isolated-build-test', 'audition-only'].includes(manifest.channel)) return {channel:'private'};
  const actual = fs.readFileSync(path.join(projectRoot, NATIVE_CAPABILITIES_PATH), 'utf8');
  if (actual !== FORMAL_NATIVE_CAPABILITIES_SOURCE) throw Error('Formal Harmony native capabilities missing or mismatched');
  return {channel:manifest.channel, onlineLearningAssistant:false};
}
module.exports = {FORMAL_NATIVE_CAPABILITIES_SOURCE, NATIVE_CAPABILITIES_PATH, verifyBuildCapabilities};

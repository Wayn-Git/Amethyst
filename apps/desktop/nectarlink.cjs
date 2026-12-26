const fs = require('node:fs');
const path = require('node:path');

function nectarlinkEnvironment({ isPackaged, resourcesPath, projectRoot, env = process.env, platform = process.platform }) {
  if (env.AMETHYST_NECTARLINK_BIN) return {};
  const executable = platform === 'win32' ? 'nectarlink.exe' : 'nectarlink';
  const candidate = path.join(isPackaged ? resourcesPath : path.join(projectRoot, 'resources'), 'bin', executable);
  return fs.existsSync(candidate) ? { AMETHYST_NECTARLINK_BIN: candidate } : {};
}

module.exports = { nectarlinkEnvironment };

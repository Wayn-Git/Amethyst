const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { nectarlinkEnvironment } = require('./nectarlink.cjs');

test('resolves packaged and development engines without overriding explicit configuration', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'amethyst-native-'));
  try {
    const options = { isPackaged: false, projectRoot: root, resourcesPath: path.join(root, 'resources'), env: {}, platform: 'linux' };
    assert.deepEqual(nectarlinkEnvironment(options), {});
    const bin = path.join(root, 'resources', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'nectarlink'), '');
    const expected = { AMETHYST_NECTARLINK_BIN: path.join(bin, 'nectarlink') };
    assert.deepEqual(nectarlinkEnvironment(options), expected);
    assert.deepEqual(nectarlinkEnvironment({ ...options, isPackaged: true }), expected);
    assert.deepEqual(nectarlinkEnvironment({ ...options, env: { AMETHYST_NECTARLINK_BIN: '/custom/engine' } }), {});
    fs.writeFileSync(path.join(bin, 'nectarlink.exe'), '');
    assert.deepEqual(nectarlinkEnvironment({ ...options, platform: 'win32' }), { AMETHYST_NECTARLINK_BIN: path.join(bin, 'nectarlink.exe') });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Builds the Windows installers in the one order that works: the window first,
// because the app carries a copy of it as its uninstaller.
//   node scripts/build-setup.cjs [--test] [output folder]
// --test builds OfflogSetupTest, which shares nothing with the real Offlog.
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const args = process.argv.slice(2), test = args.includes('--test');
const root = path.join(__dirname, '..');
const out = path.resolve(args.find(a => !a.startsWith('--')) ?? path.join(root, 'setup/target'));
const name = test ? 'OfflogSetupTest' : 'Offlog';
const version = require('../src-tauri/tauri.conf.json').version;
const run = (cwd, env, ...cmd) => execFileSync(cmd[0], cmd.slice(1), { cwd, stdio: 'inherit', env: { ...process.env, ...env } });

const ui = path.join(root, 'setup/target/release/offlog-setup.exe');
const env = test ? { OFFLOG_SETUP_TEST: '1' } : {};
run(path.join(root, 'setup'), env, 'cargo', 'build', '--release', '--locked');
// Local builds have no updater key.
const conf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'offlog-conf-')), 'conf.json');
fs.writeFileSync(conf, JSON.stringify({ ...(test && { productName: name, mainBinaryName: name, identifier: 'com.offlog.setuptest' }), bundle: { createUpdaterArtifacts: false } }));
run(root, { CARGO_PROFILE_RELEASE_INCREMENTAL: 'true' }, 'cargo', 'tauri', 'build', '--config', 'src-tauri/tauri.setup.conf.json', '--config', conf);
fs.rmSync(path.dirname(conf), { recursive: true });
run(root, {}, process.execPath, path.join(__dirname, 'pack-setup.cjs'), ui, path.join(root, `src-tauri/target/release/bundle/nsis/${name}_${version}_x64-setup.exe`), path.join(out, `${name}_${version}_Setup.exe`));

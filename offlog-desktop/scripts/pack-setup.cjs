// Puts the plain installer behind the Setup window's exe: one file to download.
// node scripts/pack-setup.cjs <setup window exe> <plain installer> <output>
const fs = require('fs');
const [ui, installer, out] = process.argv.slice(2);
if (!out) { console.error('usage: pack-setup.cjs <setup exe> <installer exe> <output>'); process.exit(1); }
const body = fs.readFileSync(installer);
const len = Buffer.alloc(8);
len.writeBigUInt64LE(BigInt(body.length));
// Read back by split() in setup/src/engine.rs.
fs.writeFileSync(out, Buffer.concat([fs.readFileSync(ui), body, len, Buffer.from('OFFLOGPK')]));
console.log(`${out}: ${(fs.statSync(out).size / 1e6).toFixed(2)} MB (window ${(fs.statSync(ui).size / 1e6).toFixed(2)}, installer ${(body.length / 1e6).toFixed(2)})`);

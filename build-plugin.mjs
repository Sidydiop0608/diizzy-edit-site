// Netlify : reconstruit le zip du plugin (diizzy-edit-plugin.bin) à partir du dossier « telechargement »
// Chaque fichier est vérifié (empreinte MD5). Le testeur télécharge « Diizzy_Edit_Windows_Mac.zip ».
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const PLAN = [["Diizzy Edit/install.ps1", "f395fabad1fd06569ed5dd1be267f342", 0], ["Diizzy Edit/EXPORTER_ORIGINAL.jsx", "44962dffa9442298fdc43667b4512fcf", 0], ["Diizzy Edit/EXPORTER_POUR_ANALYSE.jsx", "3c948e65f0f0fe30c7dd9d0bd3a1bfe9", 0], ["Diizzy Edit/GUIDE.txt", "20760ea5f0b88a336c39da064e3b0f5e", 0], ["Diizzy Edit/install_mac.sh", "aa1f457a00b2e703779f5f85353ead96", 1], ["Diizzy Edit/INSTALLER (Mac).command", "49047db58b0a7bf4a02b64979ab0523b", 1], ["Diizzy Edit/REPARER le panneau (Mac).command", "ba20e673ade3640eaeef31506c5282ce", 1], ["Diizzy Edit/INSTALLER.bat", "70262ad3772e8e6384a0aeb3f1c325d3", 0], ["Diizzy Edit/METTRE_A_JOUR_PANNEAU.jsx", "05676c84b1cb6505c347308bccb93c9b", 0], ["Diizzy Edit/DESINSTALLER.bat", "8fb18357be5413069e33345163440f91", 0], ["Diizzy Edit/DESINSTALLER (Mac).command", "800bb2cb6b7fc1f7929dbfaee4c5c4f0", 1], ["Diizzy Edit/cep/presets.js", "4b55ea58e0654b206412cd8c70cc8326", 0], ["Diizzy Edit/cep/styles.css", "281ac0befdf29ab12bb814de0863debd", 0], ["Diizzy Edit/cep/index.html", "90bdbc56f60707dcb88281551da7df34", 0], ["Diizzy Edit/cep/main.js", "96152146eadaf030324e892d7ed61fe2", 0], ["Diizzy Edit/cep/CSXS/manifest.xml", "98446cbe89ecc7988703ac806fac7270", 0], ["Diizzy Edit/cep/img/diizzy_edit_logo.svg", "92d4af9219341ee8afc7a88ccf3121da", 0], ["Diizzy Edit/cep/img/diizzy_edit_logo_inverse.svg", "9b56631e6b6439182a2a964454eab15a", 0], ["Diizzy Edit/cep/icons/icon_dark_normal@2x.png", "ce8a015ef4db66160fcd7a1fc7a7d71b", 0], ["Diizzy Edit/cep/icons/icon_dark_rollover@2x.png", "ce8a015ef4db66160fcd7a1fc7a7d71b", 0], ["Diizzy Edit/cep/icons/icon_rollover@2x.png", "ce8a015ef4db66160fcd7a1fc7a7d71b", 0], ["Diizzy Edit/cep/icons/icon_dark_rollover.png", "98f2adb813e0e51046898b1ee3bdac49", 0], ["Diizzy Edit/cep/icons/icon_dark_normal.png", "98f2adb813e0e51046898b1ee3bdac49", 0], ["Diizzy Edit/cep/icons/icon_normal.png", "98f2adb813e0e51046898b1ee3bdac49", 0], ["Diizzy Edit/cep/icons/icon_normal@2x.png", "ce8a015ef4db66160fcd7a1fc7a7d71b", 0], ["Diizzy Edit/cep/icons/icon_rollover.png", "98f2adb813e0e51046898b1ee3bdac49", 0], ["Diizzy Edit/cep/jsx/host.jsx", "acf995ad6229fc2a193c4c7e5a5b1ffb", 0], ["Diizzy Edit/engine/requirements.txt", "4422afe71806a11eea27fd2fe2d5ae85", 0], ["Diizzy Edit/engine/server.py", "123c9c07c4a9986eaaae5cfe77ca682e", 0], ["Diizzy Edit/engine/eclat/glasses.py", "8b21709c5d9a1feb391d045d137994d6", 0], ["Diizzy Edit/engine/eclat/hair.py", "fbf7efbbad867a731fc3213512ec76bd", 0], ["Diizzy Edit/engine/eclat/__init__.py", "bb78c74f6ef19e74225c8f4576ca9bc5", 0], ["Diizzy Edit/engine/eclat/skin.py", "41cd04f1fb872f056366950cb69b0920", 0], ["Diizzy Edit/engine/eclat/licence.py", "819366c59b1dfa96605dd4431a2a08ce", 0], ["Diizzy Edit/engine/eclat/util.py", "2f1625f70df4c7759fed23fa5c2701ed", 0], ["Diizzy Edit/engine/eclat/face.py", "dd5c82c13d608a5ac076f84086400000", 0], ["Diizzy Edit/engine/eclat/exterieur.py", "fc32d69a068c9be0cb232d3512a27a14", 0], ["Diizzy Edit/engine/eclat/clothes.py", "de10ad1d61fe4d22ec6029fe59994860", 0], ["Diizzy Edit/engine/eclat/background.py", "19142f9aaa23b34d830992ede67a8526", 0], ["Diizzy Edit/engine/eclat/dodgeburn.py", "49bca911734dd2017ca876c38210c0ab", 0], ["Diizzy Edit/engine/eclat/style.py", "6df06cedf8dfc253fe3626cf68497f8e", 0], ["Diizzy Edit/engine/eclat/color.py", "d38bf5ac16e5e13fa55403e51a5b4864", 0], ["Diizzy Edit/engine/eclat/pipeline.py", "7918f1faa341bcbc67fd2fa6670f5e44", 0], ["Diizzy Edit/engine/eclat/details.py", "c038cf6ec6f5092126edb369df080071", 0], ["Diizzy Edit/engine/eclat/analysis.py", "349c40bb3cf93702521ba93bfac372cb", 0], ["Diizzy Edit/engine/eclat/diagnostic.py", "9968c13a78a17df29e9dfa09a7d76e12", 0], ["Diizzy Edit/outils/Diizzy Edit - Démarrer le moteur.command", "59ee3e825d3b126fed48441b9567d080", 1], ["Diizzy Edit/outils/DEMARRER_MOTEUR.bat", "75d5d5466143fda47d45ee5b8e4018d8", 0], ["Diizzy Edit/outils/Diizzy Edit - Arrêter le moteur.command", "aa7b560846fa7b06deeeffbdf925acb9", 1], ["Diizzy Edit/outils/ARRETER_MOTEUR.bat", "9b220945915f37685ef2647e20a9fd8e", 0]];

const T = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

const locals = [], centrals = []; let off = 0;
for (const [path, md5, exe] of PLAN) {
  const src = 'telechargement/' + path.split('/').pop();
  const data = fs.readFileSync(src);
  const h = crypto.createHash('md5').update(data).digest('hex');
  if (h !== md5) { console.error('Fichier différent de la version attendue : ' + src); process.exit(1); }
  const comp = zlib.deflateRawSync(data, { level: 9 });
  const name = Buffer.from(path, 'utf8'), crc = crc32(data);
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
  lh.writeUInt16LE(8, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0x5A21, 12); lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0x5A21, 14); ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28);
  ch.writeUInt32LE(((exe ? 0o100755 : 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42);
  locals.push(lh, name, comp); centrals.push(ch, name);
  off += 30 + name.length + comp.length;
}
const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(PLAN.length, 8); end.writeUInt16LE(PLAN.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
const zipBuf = Buffer.concat([...locals, cd, end]);
fs.writeFileSync('diizzy-edit-plugin.bin', zipBuf);
// copie pour la fonction /api/telecharger (le fichier public est bloqué : il faut un code valide)
fs.writeFileSync('netlify/lib/plugin-zip.mjs', 'export default ' + JSON.stringify(zipBuf.toString('base64')) + ';\n');
console.log('Zip du plugin reconstruit : ' + PLAN.length + ' fichiers vérifiés.');

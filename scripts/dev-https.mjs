import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

function getLanIpv4Addresses() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        ips.push(entry.address);
      }
    }
  }
  return ips;
}

const port = process.env.PORT || '5173';
const lanIps = getLanIpv4Addresses();

console.log('\n=== Pinch Siege Mobile HTTPS Dev Server ===');
console.log(`Local HTTPS:  https://localhost:${port}`);
if (lanIps.length > 0) {
  for (const ip of lanIps) {
    console.log(`Phone URL:    https://${ip}:${port}`);
  }
} else {
  console.log('Phone URL:    https://<your-computer-lan-ip>:' + port);
}
console.log(
  'Note: Accept the self-signed dev certificate prompt once in Android Chrome or iPhone Safari so camera & mic APIs work over HTTPS.\n',
);

const viteBin = path.resolve(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');
const child = spawn(process.execPath, [viteBin, '--host', '--port', port], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_HTTPS: '1',
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});

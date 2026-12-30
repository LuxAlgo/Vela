import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['backend/market-server.mjs'], {
    stdio: 'inherit',
    env: { ...process.env, VANTAGE_BACKEND_PORT: '5191' },
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'vite.vantage.config.ts'], {
    stdio: 'inherit',
  }),
];

function stop() {
  for (const child of children) child.kill('SIGTERM');
  process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

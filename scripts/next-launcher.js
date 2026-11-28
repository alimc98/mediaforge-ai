/**
 * Cross-platform Next.js launcher.
 *
 * Respects HOST and PORT environment variables (defaults 0.0.0.0:3000) for
 * both development and production, without shell-specific syntax:
 *
 *   HOST=0.0.0.0 PORT=8080 npm run dev
 *   HOST=0.0.0.0 PORT=8080 npm start
 *   MOCK_AI=true npm run dev          (mock mode)
 *
 * Note: binding to 0.0.0.0 exposes the app on your network. MediaForge is a
 * single-user app without authentication — see SECURITY.md before exposing
 * it beyond localhost.
 */
const { spawn } = require('child_process');
const path = require('path');

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const useMock = process.argv.includes('--mock') || process.env.MOCK_AI === 'true' || process.env.MOCK_AI === '1';

// Flag overrides (--host/--port) take precedence over env (HOST/PORT).
function flagValue(name) {
  const i = process.argv.indexOf(name);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const host = flagValue('--host') || process.env.HOST || '0.0.0.0';
const port = flagValue('--port') || process.env.PORT || '3000';

const args = [path.join('node_modules', 'next', 'dist', 'bin', 'next'), mode, '-H', host, '-p', port];

const env = { ...process.env };
if (useMock) env.MOCK_AI = 'true';

console.log(`[MediaForge] next ${mode} on http://${host}:${port}${useMock ? ' (MOCK MODE)' : ''}`);

const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));

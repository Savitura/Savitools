// Stand-in for `next start` in scripts/smoke-web-routes-deadline.test.mjs (#779).
// Usage: node smoke-stub-server.mjs <port> <mode>
//   mode "never-listens": starts but never binds the port (startup stalls)
//   mode "stall-route":   serves HTML, but /stall sends headers and never ends
//   mode "healthy":       serves HTML for every route
// It also starts a long-lived grandchild, like Next.js workers, and prints
// both pids so the test can prove the whole group is stopped.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const [port, mode] = process.argv.slice(2);
const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
console.log(`pids ${process.pid} ${worker.pid}`);

const page = `<!doctype html><html><body>${'<p>stub route</p>'.repeat(20)}</body></html>`;

if (mode !== 'never-listens') {
  createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    if (mode === 'stall-route' && req.url === '/stall') {
      res.write('<!doctype html>');
      return; // never ends the body
    }
    res.end(page);
  }).listen(Number(port), '127.0.0.1');
}

setInterval(() => {}, 1000);

/** Stands in for huggingface.co with files from a folder, so the tests can run without a network. */
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function serveModels(dir) {
  const tmp = mkdtempSync(join(tmpdir(), 'hearsage-'));
  const [key, cert] = [join(tmp, 'key.pem'), join(tmp, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=huggingface.co', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const m = req.url.match(/^\/onnx-community\/([\w.-]+)\/resolve\/[0-9a-f]{40}\/((?:onnx\/)?[\w.-]+)$/);
    const path = m && join(dir, m[1], m[2]);
    res.setHeader('access-control-allow-origin', '*');
    if (!path || !existsSync(path)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-length': statSync(path).size });
    createReadStream(path).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    args: [`--host-resolver-rules=MAP huggingface.co:443 127.0.0.1:${server.address().port}`, '--ignore-certificate-errors', '--no-proxy-server'],
    close: () => server.close(),
  };
}

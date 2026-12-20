'use strict';

const http = require('node:http');
const net = require('node:net');
const dns = require('node:dns');

const registries = new Set([
  'registry.npmjs.org', 'registry.yarnpkg.com',
  'repo.maven.apache.org', 'repo1.maven.org',
  'plugins.gradle.org', 'repo.gradle.org', 'downloads.gradle.org', 'services.gradle.org',
  'pypi.org', 'files.pythonhosted.org',
]);
const nonPublic = new net.BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) {
  nonPublic.addSubnet(address, prefix);
}

const [mode, endpoint] = process.argv.slice(2);
if (mode === 'relay') {
  const socket = net.connect({ port: Number(endpoint), host: 'localhost', autoSelectFamily: true });
  socket.on('error', () => { process.exitCode = 1; process.stdin.destroy(); });
  socket.on('close', () => process.stdin.destroy());
  process.stdout.on('error', () => socket.destroy());
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
} else if (mode === 'proxy') {
  const proxy = http.createServer((_request, response) => response.writeHead(403).end());
  proxy.maxConnections = 64;
  proxy.on('connect', (request, client, head) => {
    const match = /^([a-z0-9.-]+):443$/i.exec(request.url);
    const name = match?.[1].toLowerCase();
    if (!registries.has(name)) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const upstream = net.connect({ port: 443, host: name, family: 4, lookup(host, options, callback) {
      dns.lookup(host, { ...options, family: 4, all: false }, (error, address, family) => {
        if (error || nonPublic.check(address)) callback(error || new Error('Private registry address'));
        else callback(null, address, family);
      });
    } });
    client.setTimeout(120_000, () => client.destroy());
    upstream.setTimeout(120_000, () => upstream.destroy());
    client.once('error', () => upstream.destroy());
    client.once('close', () => upstream.destroy());
    upstream.once('error', () => client.destroy());
    upstream.once('close', () => client.destroy());
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
  });
  proxy.listen(3128, endpoint);
}

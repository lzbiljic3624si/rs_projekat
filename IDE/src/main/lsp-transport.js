'use strict';

const MAX_MESSAGE = 32 * 1024 * 1024;

class LspTransport {
  send(session, message) {
    if (session.closed || !session.child?.stdin.writable) return;
    const json = JSON.stringify({ jsonrpc: '2.0', ...message });
    session.child.stdin.write('Content-Length: ' + Buffer.byteLength(json) + '\r\n\r\n' + json);
  }

  sendRequest(session, method, params, timeout = 15_000) {
    if (session.closed) return Promise.reject(new Error('Projekat je promenjen.'));
    const id = ++session.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        this.send(session, { method: '$/cancelRequest', params: { id } });
        reject(new Error('Jezički server još nije odgovorio.'));
      }, timeout);
      session.pending.set(id, { resolve, reject, timer });
      this.send(session, { method, id, params });
    });
  }

  read(session, chunk) {
    if (session.closed) return;
    session.buffer = Buffer.concat([session.buffer, chunk]);
    while (session.buffer.length) {
      const boundary = session.buffer.indexOf('\r\n\r\n');
      if (boundary < 0 && session.buffer.length < 4096) return;
      const length = boundary < 0 ? NaN : Number(/Content-Length:\s*(\d+)/i.exec(session.buffer.toString('ascii', 0, boundary))?.[1]);
      if (!Number.isSafeInteger(length) || length < 1 || length > MAX_MESSAGE) {
        this.fail(session, new Error('Neispravan odgovor jezičkog servera.'));
        return;
      }
      const end = boundary + 4 + length;
      if (session.buffer.length < end) return;
      try {
        const message = JSON.parse(session.buffer.toString('utf8', boundary + 4, end));
        session.buffer = session.buffer.subarray(end);
        this.receive(session, message);
      } catch {
        this.fail(session, new Error('Neispravan JSON odgovor jezičkog servera.'));
        return;
      }
    }
  }

  receive(session, message) {
    if (message.id == null) {
      session.onNotification?.(message);
      return;
    }
    if (message.method) {
      if (message.method === 'workspace/configuration') {
        const result = (message.params?.items || []).map(({ section }) =>
          section ? section.split('.').reduce((value, key) => value?.[key], session.settings) ?? null : session.settings);
        this.send(session, { id: message.id, result });
      } else if (['client/registerCapability', 'client/unregisterCapability', 'window/workDoneProgress/create'].includes(message.method)) {
        this.send(session, { id: message.id, result: null });
      } else {
        this.send(session, { id: message.id, error: { code: -32601, message: 'Unsupported client request' } });
      }
      return;
    }
    const pending = session.pending.get(message.id);
    if (!pending) return;
    session.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  }

  fail(session, error) {
    if (session.closed) return;
    if (this.current === session) this.current = null;
    session.closed = true;
    for (const { reject, timer } of session.pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    session.pending.clear();
    if (session.stop) session.stop();
    else if (session.child && session.child.exitCode === null && !session.child.killed) session.child.kill();
  }
}

module.exports = { LspTransport };

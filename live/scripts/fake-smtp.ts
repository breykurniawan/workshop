/**
 * Server SMTP tiruan untuk pengujian lokal. Hanya mendengarkan di 127.0.0.1
 * dan tidak pernah membuka koneksi keluar. Mendukung EHLO, AUTH PLAIN/LOGIN,
 * MAIL FROM, RCPT TO, DATA, RSET, NOOP, dan QUIT.
 */
import { createServer, type Server, type Socket } from 'node:net';

export interface CapturedMail {
  from: string;
  to: string[];
  raw: string;
}

export interface FakeSmtp {
  host: string;
  port: number;
  mode: 'accept' | 'reject' | 'rejectRcpt';
  mails: CapturedMail[];
  close(): Promise<void>;
}

export async function startFakeSmtp(): Promise<FakeSmtp> {
  const mails: CapturedMail[] = [];
  const sockets = new Set<Socket>();
  const state = { mode: 'accept' as FakeSmtp['mode'] };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let lineBuf = '';
    let inData = false;
    let dataLines: string[] = [];
    let from = '';
    let to: string[] = [];
    let loginStep = 0;
    socket.write('220 localhost fake ESMTP\r\n');

    socket.on('data', (chunk) => {
      lineBuf += chunk.toString('binary');
      let idx: number;
      while ((idx = lineBuf.indexOf('\r\n')) !== -1) {
        const line = lineBuf.slice(0, idx);
        lineBuf = lineBuf.slice(idx + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            mails.push({ from, to: [...to], raw: dataLines.join('\r\n') });
            dataLines = [];
            socket.write('250 2.0.0 OK queued\r\n');
          } else {
            dataLines.push(line.startsWith('..') ? line.slice(1) : line);
          }
          continue;
        }
        if (loginStep === 1) {
          loginStep = 2;
          socket.write('334 UGFzc3dvcmQ6\r\n');
          continue;
        }
        if (loginStep === 2) {
          loginStep = 0;
          socket.write('235 2.7.0 Authentication successful\r\n');
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
          socket.write('250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250-SIZE 20971520\r\n250 8BITMIME\r\n');
        } else if (upper.startsWith('AUTH PLAIN')) {
          socket.write('235 2.7.0 Authentication successful\r\n');
        } else if (upper.startsWith('AUTH LOGIN')) {
          loginStep = 1;
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (upper.startsWith('MAIL FROM')) {
          from = line.slice(line.indexOf(':') + 1).trim();
          if (state.mode === 'reject') socket.write('451 4.3.0 Temporary local failure\r\n');
          else socket.write('250 2.1.0 OK\r\n');
        } else if (upper.startsWith('RCPT TO')) {
          to.push(line.slice(line.indexOf(':') + 1).trim());
          if (state.mode === 'rejectRcpt') socket.write('550 5.1.1 Recipient rejected\r\n');
          else socket.write('250 2.1.5 OK\r\n');
        } else if (upper === 'DATA') {
          inData = true;
          dataLines = [];
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper === 'RSET') {
          from = '';
          to = [];
          socket.write('250 2.0.0 OK\r\n');
        } else if (upper === 'NOOP') {
          socket.write('250 2.0.0 OK\r\n');
        } else if (upper === 'QUIT') {
          socket.write('221 2.0.0 Bye\r\n');
          socket.end();
        } else {
          socket.write('250 2.0.0 OK\r\n');
        }
      }
    });
    socket.on('error', () => undefined);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Server SMTP uji gagal dibuat.');
  return {
    host: '127.0.0.1',
    port: address.port,
    get mode() {
      return state.mode;
    },
    set mode(value: FakeSmtp['mode']) {
      state.mode = value;
    },
    mails,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Ambil lampiran PDF (base64) dari pesan mentah; null bila tidak ada. */
export function pdfAttachmentOf(raw: string, filenameHint?: string): Buffer | null {
  const parts = raw.split(/\r\n--/);
  for (const part of parts) {
    if (!/Content-Type:\s*application\/pdf/i.test(part)) continue;
    if (filenameHint && !part.toLowerCase().includes(filenameHint.toLowerCase())) continue;
    const splitAt = part.indexOf('\r\n\r\n');
    if (splitAt < 0) continue;
    const body = part.slice(splitAt + 4).replace(/\r\n/g, '').trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(body)) continue;
    return Buffer.from(body, 'base64');
  }
  return null;
}

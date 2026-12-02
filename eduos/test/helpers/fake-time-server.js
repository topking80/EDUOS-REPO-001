// A local SNTP server for tests (test/clock-check.test.js, district setup).
import dgram from "node:dgram";

const NTP_EPOCH = 2208988800;
const put = (buf, ms, at) => { buf.writeUInt32BE(Math.floor(ms / 1000) + NTP_EPOCH, at); buf.writeUInt32BE(Math.floor(((ms % 1000) / 1000) * 2 ** 32), at + 4); };

/** A time server whose clock is `skewMs` ahead of ours (negative: behind). */
export async function fakeTimeServer({ skewMs = 0, stratum = 2, leap = 0, echo = true, silent = false } = {}) {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (msg, rinfo) => {
    if (silent) return;
    const out = Buffer.alloc(48);
    out[0] = (leap << 6) | (4 << 3) | 4; out[1] = stratum;
    if (echo) msg.copy(out, 24, 40, 48); // originate = the client's transmit
    put(out, Date.now() + skewMs, 32); put(out, Date.now() + skewMs, 40);
    socket.send(out, rinfo.port, rinfo.address);
  });
  await new Promise(r => socket.bind(0, "127.0.0.1", r));
  return { server: `127.0.0.1:${socket.address().port}`, close: () => new Promise(r => socket.close(r)) };
}

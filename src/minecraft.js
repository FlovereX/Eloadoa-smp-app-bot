import net from "node:net";

export function varInt(number) {
  let n = number >>> 0;
  const result = [];
  do {
    let b = n & 127; n >>>= 7;
    if (n) b |= 128;
    result.push(b);
  } while (n);
  return Buffer.from(result);
}
export function readVarInt(buffer, offset = 0) {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buffer.length) return null;
    const b = buffer[offset + i];
    if (i === 4 && (b & 240)) throw new Error("Invalid VarInt");
    value |= (b & 127) << (7 * i);
    if (!(b & 128)) return { value, length: i + 1 };
  }
  throw new Error("Invalid VarInt");
}
function string(value) {
  const b = Buffer.from(value, "utf8");
  return Buffer.concat([varInt(b.length), b]);
}
function packet(payload) { return Buffer.concat([varInt(payload.length), payload]); }
export function statusRequest(host, port) {
  const p = Buffer.alloc(2); p.writeUInt16BE(port);
  return Buffer.concat([
    packet(Buffer.concat([varInt(0), varInt(-1), string(host), p, varInt(1)])),
    packet(varInt(0)),
  ]);
}
export function parseStatus(buffer) {
  const frame = readVarInt(buffer);
  if (!frame) return null;
  if (frame.value < 1 || frame.value > 262144) throw new Error("Invalid status packet size");
  if (buffer.length < frame.length + frame.value) return null;
  const data = buffer.subarray(frame.length, frame.length + frame.value);
  const id = readVarInt(data);
  if (id?.value !== 0) throw new Error("Unexpected status packet");
  const length = readVarInt(data, id.length);
  if (!length || length.value < 2 || id.length + length.length + length.value !== data.length) throw new Error("Invalid status response length");
  const json = JSON.parse(data.subarray(id.length + length.length).toString("utf8"));
  const online = json.players?.online, max = json.players?.max;
  return {
    online: Number.isSafeInteger(online) && online >= 0 ? online : null,
    max: Number.isSafeInteger(max) && max >= 0 ? max : null,
    version: typeof json.version?.name === "string" ? json.version.name.slice(0, 100) : null,
  };
}
export function pingMinecraft(host, port, timeout = 4500) {
  if (!host) return Promise.reject(new Error("Minecraft host is not configured"));
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let buffer = Buffer.alloc(0), done = false;
    const started = Date.now();
    const timer = setTimeout(() => finish(new Error("Status request timed out")), timeout);
    function finish(error, result) {
      if (done) return;
      done = true; clearTimeout(timer); socket.destroy();
      error ? reject(error) : resolve({ ...result, latency: Date.now() - started });
    }
    socket.once("connect", () => socket.write(statusRequest(host, port)));
    socket.once("error", finish);
    socket.once("close", () => finish(new Error("Server closed the status connection")));
    socket.on("data", chunk => {
      try {
        if (buffer.length + chunk.length > 262149) throw new Error("Oversized status response");
        buffer = Buffer.concat([buffer, chunk]);
        const result = parseStatus(buffer);
        if (result) finish(null, result);
      } catch (error) { finish(error); }
    });
  });
}
// All users share one short cache and one in-flight request. No arbitrary hosts accepted.
export function createStatusService(config, ping = pingMinecraft, now = Date.now) {
  let cached, expires = 0, inFlight;
  return function status() {
    if (cached && now() < expires) return Promise.resolve(cached);
    if (inFlight) return inFlight;
    inFlight = Promise.resolve().then(() => ping(config.queryHost || config.host, config.queryPort || config.javaPort))
      .then(result => ({ reachable: true, ...result }), () => ({ reachable: false }))
      .then(result => { cached = { ...result, checkedAt: now() }; expires = now() + 15000; return cached; })
      .finally(() => { inFlight = undefined; });
    return inFlight;
  };
}

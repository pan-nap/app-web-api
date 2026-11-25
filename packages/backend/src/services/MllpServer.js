import net from 'node:net';
import { workflowConfig } from '#config/workflow';
import { Hl7Service } from '#services/Hl7Service';

const VT = 0x0b;
const FS = 0x1c;

export class MllpServer {
  constructor(options = {}) {
    this.options = {
      host: options.host ?? workflowConfig.hl7.host,
      port: options.port ?? workflowConfig.hl7.port,
      timeoutMs: options.timeoutMs ?? workflowConfig.hl7.timeoutMs,
      maxMessageBytes: options.maxMessageBytes ?? workflowConfig.hl7.maxMessageBytes,
      maxBufferedBytes: options.maxBufferedBytes ?? workflowConfig.hl7.maxBufferedBytes,
      service: options.service || new Hl7Service(),
    };
    this.server = null;
    this.sockets = new Set();
    this._listeningPromise = null;
  }

  async start() {
    if (this.server?.listening) return this;
    if (this._listeningPromise) return this._listeningPromise;
    this._listeningPromise = new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      this.server = net.createServer((socket) => this.handleConnection(socket));
      this.server.once('error', onError);
      this.server.listen(this.options.port, this.options.host, () => {
        this.server.removeListener('error', onError);
        this.server.on('error', (error) => console.error('MLLP 服务器错误:', error));
        this.options.port = this.server.address().port;
        resolve(this);
      });
    });
    return this._listeningPromise;
  }

  get port() {
    return this.server?.address()?.port ?? this.options.port;
  }

  handleConnection(socket) {
    this.sockets.add(socket);
    socket.setNoDelay(true);
    let pending = Buffer.alloc(0);
    let frameParts = [];
    let frameSize = 0;
    let discarding = false;
    let processing = false;
    const frames = [];
    const lowWaterMark = Math.floor(this.options.maxBufferedBytes / 2);
    let bufferedBytes = 0;
    let paused = false;
    let timer = null;

    const clearQueue = () => {
      frames.length = 0;
      bufferedBytes = 0;
      pending = Buffer.alloc(0);
      frameParts = [];
      frameSize = 0;
      discarding = false;
    };
    const updateBackpressure = () => {
      if (socket.destroyed) return;
      if (!paused && bufferedBytes > this.options.maxBufferedBytes) {
        paused = true;
        socket.pause();
      } else if (paused && bufferedBytes <= lowWaterMark) {
        paused = false;
        socket.resume();
      }
    };
    const close = () => {
      if (timer) clearTimeout(timer);
      clearQueue();
      socket.destroy();
      this.sockets.delete(socket);
    };
    const reset = () => {
      clearQueue();
      socket.setTimeout(this.options.timeoutMs);
    };
    const append = (part) => {
      const remaining = this.options.maxMessageBytes - frameSize;
      if (part.length > remaining) {
        frameParts.push(part.subarray(0, remaining));
        frameSize = this.options.maxMessageBytes;
        discarding = true;
        frames.push(null);
        bufferedBytes += this.options.maxMessageBytes;
      } else {
        frameParts.push(part);
        frameSize += part.length;
      }
    };
    const processFrame = async (frame) => {
      socket.setTimeout(0);
      try {
        if (frame === null) {
          socket.write(Buffer.from(`\u000bMSH|^~\\&|HS_PACS|ORTHANC|HS_PACS|ORTHANC|${dateTime()}||ACK^O01|TOO_LARGE|P|2.5\rMSA|AE|TOO_LARGE\rERR|||HL7 message exceeds size limit\u001c\r`, 'utf8'));
          return;
        }
        const { ack } = await this.options.service.process(frame);
        if (!socket.destroyed) socket.write(ack);
      } catch (error) {
        console.error('MLLP 消息处理错误:', error);
      } finally {
        if (!socket.destroyed) socket.setTimeout(this.options.timeoutMs);
      }
    };
    const processFrames = async () => {
      if (processing || socket.destroyed) return;
      processing = true;
      try {
        while (frames.length > 0 && !socket.destroyed) {
          const next = frames.shift();
          bufferedBytes -= next === null ? this.options.maxMessageBytes : next.length;
          updateBackpressure();
          await processFrame(next);
        }
      } finally {
        processing = false;
        if (frames.length > 0 && !socket.destroyed) setImmediate(() => processFrames().catch(close));
      }
    };
    const parse = (chunk) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      let offset = 0;
      while (offset < pending.length) {
        if (discarding) {
          const end = pending.indexOf(FS, offset);
          if (end === -1) {
            pending = Buffer.alloc(0);
            return;
          }
          discarding = false;
          offset = end + 1;
          continue;
        }
        if (frameParts.length === 0) {
          const start = pending.indexOf(VT, offset);
          if (start === -1) {
            pending = Buffer.alloc(0);
            return;
          }
          offset = start + 1;
          frameSize = 0;
        }
        const end = pending.indexOf(FS, offset);
        const part = pending.subarray(offset, end === -1 ? pending.length : end);
        append(part);
        if (end === -1) {
          pending = Buffer.alloc(0);
          return;
        }
        if (!discarding && frameParts.length > 0) {
          const completed = Buffer.concat(frameParts);
          frames.push(completed);
          bufferedBytes += completed.length;
        }
        frameParts = [];
        frameSize = 0;
        offset = end + 1;
      }
      pending = Buffer.alloc(0);
    };

    socket.on('data', (chunk) => {
      parse(chunk);
      updateBackpressure();
      setImmediate(() => processFrames().catch((error) => {
        console.error('MLLP 分帧错误:', error);
        close();
      }));
    });
    socket.on('timeout', close);
    socket.on('error', close);
    socket.on('close', () => {
      if (timer) clearTimeout(timer);
      clearQueue();
      this.sockets.delete(socket);
    });
    reset();
  }

  async close() {
    const server = this.server;
    if (!server) return;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
    this.server = null;
    this._listeningPromise = null;
  }
}

const dateTime = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

export default MllpServer;

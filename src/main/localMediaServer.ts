import { createReadStream, statSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { inferMediaContentType } from "./castProtocol";

/**
 * Lightweight local LAN HTTP server for:
 *  1) Byte-range (206) + HEAD/OPTIONS streaming of local PC video/audio/photo files to Cast devices.
 *  2) Live chunked H.264 fMP4 / WebM streaming of desktop screen capture to Cast devices.
 */
export class LocalMediaServer {
  private server: http.Server | null = null;
  private port = 0;
  private currentFile: { token: string; filePath: string; contentType: string; title: string } | null =
    null;

  private liveStream: {
    token: string;
    ext: string;
    contentType: string;
    initChunk: Buffer | null;
    onReady?: () => void;
    clients: Set<http.ServerResponse>;
  } | null = null;

  private mjpegStream: {
    token: string;
    latestFrame: Buffer | null;
    clients: Set<http.ServerResponse>;
  } | null = null;

  private pickLanIpForTarget(targetHost?: string): string {
    const nets = os.networkInterfaces();
    const candidates: string[] = [];
    for (const list of Object.values(nets)) {
      for (const item of list ?? []) {
        if (item.family === "IPv4" && !item.internal) candidates.push(item.address);
      }
    }
    if (targetHost) {
      const prefix = targetHost.split(".").slice(0, 3).join(".");
      const sameSubnet = candidates.find((ip) => ip.startsWith(`${prefix}.`));
      if (sameSubnet) return sameSubnet;
    }
    return candidates[0] ?? "127.0.0.1";
  }

  private async ensureStarted(): Promise<void> {
    if (this.server && this.port > 0) return;
    await new Promise<void>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Range, Origin, Content-Type");

        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }

        if (this.mjpegStream && req.url === `/mirror/${this.mjpegStream.token}`) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            `<!doctype html><html><body style="margin:0;background:#000;overflow:hidden;display:flex;align-items:center;justify-content:center;height:100vh"><img src="/mjpeg/${this.mjpegStream.token}" style="width:100vw;height:100vh;object-fit:contain"/></body></html>`,
          );
          return;
        }

        if (this.mjpegStream && req.url === `/mjpeg/${this.mjpegStream.token}`) {
          req.socket?.setNoDelay(true);
          res.writeHead(200, {
            "Content-Type": "multipart/x-mixed-replace; boundary=frame",
            "Cache-Control": "no-cache, no-store",
            Connection: "keep-alive",
          });
          if (this.mjpegStream.latestFrame) {
            this.writeMjpegFrame(res, this.mjpegStream.latestFrame);
          }
          this.mjpegStream.clients.add(res);
          req.on("close", () => {
            this.mjpegStream?.clients.delete(res);
          });
          return;
        }

        if (
          this.liveStream &&
          req.url === `/screen/${this.liveStream.token}.${this.liveStream.ext}`
        ) {
          req.socket?.setNoDelay(true);
          res.writeHead(200, {
            "Content-Type": this.liveStream.contentType,
            "Cache-Control": "no-cache, no-store",
            Connection: "keep-alive",
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          if (this.liveStream.initChunk) {
            res.write(this.liveStream.initChunk);
          }
          this.liveStream.clients.add(res);
          req.on("close", () => {
            this.liveStream?.clients.delete(res);
          });
          return;
        }

        if (!this.currentFile || req.url !== `/media/${this.currentFile.token}`) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        try {
          const stat = statSync(this.currentFile.filePath);
          const total = stat.size;
          const range = req.headers.range;
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Content-Type", this.currentFile.contentType);

          if (req.method === "HEAD") {
            res.writeHead(200, { "Content-Length": total });
            res.end();
            return;
          }

          if (range) {
            const [s, e] = range.replace(/bytes=/, "").split("-");
            const start = Math.max(0, Number.parseInt(s || "0", 10));
            const end = e ? Math.min(total - 1, Number.parseInt(e, 10)) : total - 1;
            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${end}/${total}`,
              "Content-Length": end - start + 1,
            });
            createReadStream(this.currentFile.filePath, { start, end }).pipe(res);
          } else {
            res.writeHead(200, { "Content-Length": total });
            createReadStream(this.currentFile.filePath).pipe(res);
          }
        } catch {
          res.writeHead(500);
          res.end("File read error");
        }
      });

      srv.on("error", reject);
      srv.listen(0, "0.0.0.0", () => {
        const addr = srv.address();
        this.server = srv;
        this.port = typeof addr === "object" && addr ? addr.port : 0;
        resolve();
      });
    });
  }

  async exposeFile(
    filePath: string,
    targetHost?: string,
  ): Promise<{ url: string; contentType: string; title: string }> {
    await this.ensureStarted();
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const contentType = inferMediaContentType(filePath);
    const title = path.basename(filePath);
    this.currentFile = { token, filePath, contentType, title };
    const lanIp = this.pickLanIpForTarget(targetHost);
    return {
      url: `http://${lanIp}:${this.port}/media/${token}`,
      contentType,
      title,
    };
  }

  async startLiveStream(
    targetHost?: string,
    contentType = "video/mp4",
    onReady?: () => void,
  ): Promise<{ url: string; token: string; contentType: string }> {
    await this.ensureStarted();
    this.stopLiveStream();
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const ext = contentType.includes("mp4") ? "mp4" : "webm";
    this.liveStream = { token, ext, contentType, initChunk: null, onReady, clients: new Set() };
    const lanIp = this.pickLanIpForTarget(targetHost);
    return {
      url: `http://${lanIp}:${this.port}/screen/${token}.${ext}`,
      token,
      contentType,
    };
  }

  pushLiveChunk(chunk: Buffer): void {
    if (!this.liveStream) return;
    if (!this.liveStream.initChunk) {
      this.liveStream.initChunk = chunk;
      const cb = this.liveStream.onReady;
      this.liveStream.onReady = undefined;
      if (cb) cb();
    }
    for (const client of this.liveStream.clients) {
      try {
        // Drop stale frames if TV TCP buffer backs up, preventing latency drift
        if (client.writableLength > 512 * 1024) continue;
        client.write(chunk);
      } catch {
        this.liveStream.clients.delete(client);
      }
    }
  }

  stopLiveStream(): void {
    if (!this.liveStream) return;
    for (const client of this.liveStream.clients) {
      try {
        client.end();
      } catch {}
    }
    this.liveStream.clients.clear();
    this.liveStream = null;
  }

  private writeMjpegFrame(res: http.ServerResponse, jpeg: Buffer): void {
    res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
    res.write(jpeg);
    res.write("\r\n");
  }

  async startMjpegMirror(targetHost?: string): Promise<{ mirrorUrl: string; mjpegUrl: string }> {
    await this.ensureStarted();
    this.stopMjpegMirror();
    const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.mjpegStream = { token, latestFrame: null, clients: new Set() };
    const lanIp = this.pickLanIpForTarget(targetHost);
    return {
      mirrorUrl: `http://${lanIp}:${this.port}/mirror/${token}`,
      mjpegUrl: `http://${lanIp}:${this.port}/mjpeg/${token}`,
    };
  }

  pushMjpegFrame(jpeg: Buffer): void {
    if (!this.mjpegStream) return;
    this.mjpegStream.latestFrame = jpeg;
    for (const client of this.mjpegStream.clients) {
      try {
        if (client.writableLength > 256 * 1024) continue;
        this.writeMjpegFrame(client, jpeg);
      } catch {
        this.mjpegStream.clients.delete(client);
      }
    }
  }

  stopMjpegMirror(): void {
    if (!this.mjpegStream) return;
    for (const client of this.mjpegStream.clients) {
      try {
        client.end();
      } catch {}
    }
    this.mjpegStream.clients.clear();
    this.mjpegStream = null;
  }

  close(): void {
    this.stopLiveStream();
    this.stopMjpegMirror();
    try {
      this.server?.close();
    } catch {}
    this.server = null;
    this.port = 0;
  }
}

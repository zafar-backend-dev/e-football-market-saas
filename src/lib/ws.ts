import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAccessToken } from './crypto.ts';

interface TaggedSocket extends WebSocket {
  role?: 'SUPER_ADMIN' | 'CLIENT_ADMIN' | 'PUBLIC_WEBAPP';
  tenantId?: number | null;
  isAlive?: boolean;
}

let wss: WebSocketServer | null = null;

export function attachWebSocketServer(server: HttpServer): void {
  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (rawSocket, req) => {
    const socket = rawSocket as TaggedSocket;
    socket.isAlive = true;

    try {
      const reqUrl = new URL(req.url || '/ws', 'http://localhost');
      const token = reqUrl.searchParams.get('token');
      const publicSlug = reqUrl.searchParams.get('tenantSlug');

      if (token) {
        const claims = verifyAccessToken(token);
        if (!claims) {
          socket.close(4401, 'Unauthorized');
          return;
        }
        socket.role = claims.role;
        socket.tenantId = claims.tenant_id;
      } else if (publicSlug) {
        const parsedId = Number(reqUrl.searchParams.get('tenantId') || '0');
        socket.role = 'PUBLIC_WEBAPP';
        socket.tenantId = parsedId > 0 ? parsedId : null;
      } else {
        socket.close(4401, 'Missing auth token');
        return;
      }
    } catch {
      socket.close(4400, 'Invalid handshake');
      return;
    }

    socket.on('pong', () => {
      socket.isAlive = true;
    });

    socket.send(
      JSON.stringify({
        event: 'ws:connected',
        role: socket.role,
        tenantId: socket.tenantId,
        timestamp: new Date().toISOString(),
      }),
    );
  });

  const interval = setInterval(() => {
    if (!wss) return;
    for (const client of wss.clients) {
      const tagged = client as TaggedSocket;
      if (tagged.isAlive === false) {
        tagged.terminate();
        continue;
      }
      tagged.isAlive = false;
      tagged.ping();
    }
  }, 30000);

  wss.on('close', () => clearInterval(interval));
}

export function broadcastToTenant(
  tenantId: number | null,
  event: string,
  payload: Record<string, unknown>,
  includePublic = false,
): void {
  if (!wss) return;
  const message = JSON.stringify({
    event,
    tenantId,
    payload,
    timestamp: new Date().toISOString(),
  });
  for (const client of wss.clients) {
    const tagged = client as TaggedSocket;
    if (tagged.readyState !== WebSocket.OPEN) continue;
    const isSuper = tagged.role === 'SUPER_ADMIN';
    const isSameTenantAdmin =
      tagged.role === 'CLIENT_ADMIN' && tenantId !== null && tagged.tenantId === tenantId;
    const isSamePublicWebApp =
      includePublic &&
      tagged.role === 'PUBLIC_WEBAPP' &&
      tenantId !== null &&
      tagged.tenantId === tenantId;
    if (isSuper || isSameTenantAdmin || isSamePublicWebApp) {
      tagged.send(message);
    }
  }
}

export function broadcastToSuperAdmin(event: string, payload: Record<string, unknown>): void {
  if (!wss) return;
  const message = JSON.stringify({
    event,
    payload,
    timestamp: new Date().toISOString(),
  });
  for (const client of wss.clients) {
    const tagged = client as TaggedSocket;
    if (tagged.readyState !== WebSocket.OPEN) continue;
    if (tagged.role === 'SUPER_ADMIN') {
      tagged.send(message);
    }
  }
}

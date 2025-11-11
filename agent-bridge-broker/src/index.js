import http from 'node:http';
import { URL } from 'node:url';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.BRIDGE_BROKER_PORT || 5050);
const HOST = process.env.BRIDGE_BROKER_HOST || '127.0.0.1';
const DEFAULT_WAIT_MS = 25000;

const agents = new Map(); // agentId -> {agentId, type, metadata, status, lastHeartbeat, heartbeatIntervalMs}
const tickets = new Map(); // ticketId -> {ticketId, targetAgent, payload, metadata, expectReply, timeoutMs, status, response, createdAt, updatedAt, waiters: Set}

function jsonResponse(res, statusCode, body) {
  const payload = body ? JSON.stringify(body) : '';
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function parseJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8') || '{}';
        const data = JSON.parse(raw);
        resolve(data);
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function serializeTicket(ticket) {
  return {
    ticketId: ticket.ticketId,
    agentId: ticket.targetAgent,
    status: ticket.status,
    payload: ticket.payload,
    metadata: ticket.metadata,
    response: ticket.response,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    timeoutMs: ticket.timeoutMs,
    latencyMs: ticket.response ? new Date(ticket.response.at).getTime() - new Date(ticket.createdAt).getTime() : undefined
  };
}

function registerAgent(agentId, { type, metadata = {}, heartbeatIntervalMs }) {
  const now = new Date().toISOString();
  const record = agents.get(agentId) || { agentId };
  record.type = type ?? record.type ?? 'unknown';
  record.metadata = { ...record.metadata, ...metadata };
  record.status = 'online';
  record.lastHeartbeat = now;
  record.heartbeatIntervalMs = heartbeatIntervalMs ?? record.heartbeatIntervalMs ?? null;
  agents.set(agentId, record);
  console.log(`[bridge] registered agent`, JSON.stringify(record));
  return record;
}

function touchAgent(agentId) {
  const record = agents.get(agentId);
  if (record) {
    record.lastHeartbeat = new Date().toISOString();
    record.status = 'online';
  }
}

function addWatcher(ticket, waiter) {
  if (!ticket.waiters) {
    ticket.waiters = new Set();
  }
  ticket.waiters.add(waiter);
}

function notifyWaiters(ticket, payload) {
  if (!ticket.waiters) return;
  for (const waiter of ticket.waiters) {
    waiter(payload);
  }
  ticket.waiters.clear();
}

function listAgents({ type, status } = {}) {
  const results = [];
  for (const record of agents.values()) {
    if (type && record.type !== type) continue;
    if (status && record.status !== status) continue;
    results.push({
      agentId: record.agentId,
      type: record.type,
      status: record.status,
      lastHeartbeat: record.lastHeartbeat,
      metadata: record.metadata
    });
  }
  results.sort((a, b) => a.agentId.localeCompare(b.agentId));
  return results;
}

function handleRegister(req, res) {
  parseJson(req)
    .then(body => {
      const { agentId, type, metadata, heartbeatIntervalMs } = body || {};
      if (!agentId || typeof agentId !== 'string') {
        jsonResponse(res, 400, { error: 'agentId is required' });
        return;
      }
      const record = registerAgent(agentId, { type, metadata, heartbeatIntervalMs });
      jsonResponse(res, 200, {
        agentId: record.agentId,
        status: 'registered',
        type: record.type,
        metadata: record.metadata,
        heartbeatIntervalMs: record.heartbeatIntervalMs,
        lastHeartbeat: record.lastHeartbeat
      });
    })
    .catch(error => {
      jsonResponse(res, 400, { error: 'Invalid JSON payload', detail: error.message });
    });
}

function handleSend(agentId, req, res) {
  if (!agents.has(agentId)) {
    jsonResponse(res, 404, { error: `Agent ${agentId} is not registered` });
    console.warn(`[bridge] send_message rejected: ${agentId} not registered`);
    return;
  }

  parseJson(req)
    .then(body => {
      const {
        ticketId = randomUUID(),
        payload,
        metadata = {},
        expectReply = true,
        timeoutMs = 30000
      } = body || {};

      if ((payload ?? '') === '') {
        jsonResponse(res, 400, { error: 'payload is required' });
        return;
      }

      const now = new Date().toISOString();
      const ticket = {
        ticketId,
        targetAgent: agentId,
        payload,
        metadata,
        expectReply,
        timeoutMs,
        status: expectReply ? 'pending' : 'delivered',
        response: null,
        createdAt: now,
        updatedAt: now,
        waiters: new Set()
      };
      tickets.set(ticketId, ticket);
      console.log(`[bridge] send_message ticket=${ticketId} agent=${agentId} expectReply=${expectReply}`);

      jsonResponse(res, 202, {
        ticketId,
        status: ticket.status,
        waitEndpoint: `/replies/${ticketId}/stream`
      });
    })
    .catch(error => {
      jsonResponse(res, 400, { error: 'Invalid JSON payload', detail: error.message });
    });
}

function handleReply(req, res) {
  parseJson(req)
    .then(body => {
      const { ticketId, payload, metadata = {}, status = 'responded' } = body || {};
      if (!ticketId || typeof ticketId !== 'string') {
        jsonResponse(res, 400, { error: 'ticketId is required' });
        return;
      }
      const ticket = tickets.get(ticketId);
      if (!ticket) {
        jsonResponse(res, 404, { error: `Ticket ${ticketId} not found` });
        return;
      }

      const now = new Date().toISOString();
      ticket.status = status;
      ticket.response = {
        payload,
        metadata,
        at: now
      };
      ticket.updatedAt = now;
      tickets.set(ticketId, ticket);

      touchAgent(metadata.agent ?? ticket.targetAgent);

      const responsePayload = {
        ticketId,
        status: ticket.status,
        response: ticket.response
      };
      notifyWaiters(ticket, responsePayload);

      console.log(`[bridge] post_reply ticket=${ticketId} status=${status}`);

      res.writeHead(204);
      res.end();
    })
    .catch(error => {
      jsonResponse(res, 400, { error: 'Invalid JSON payload', detail: error.message });
    });
}

function handleGetReply(ticketId, req, res, waitMs) {
  const ticket = tickets.get(ticketId);
  if (!ticket) {
    jsonResponse(res, 404, { error: `Ticket ${ticketId} not found` });
    console.warn(`[bridge] await_reply ticket=${ticketId} not found`);
    return;
  }

  if (ticket.response) {
    jsonResponse(res, 200, {
      ticketId,
      status: ticket.status,
      response: ticket.response
    });
    console.log(`[bridge] await_reply immediate ticket=${ticketId}`);
    return;
  }

  const timeoutMs = Number.isFinite(waitMs) ? waitMs : DEFAULT_WAIT_MS;
  const timer = setTimeout(() => {
    ticket.waiters.delete(waiter);
    res.writeHead(204);
    res.end();
  }, timeoutMs);

  const waiter = payload => {
    clearTimeout(timer);
    jsonResponse(res, 200, payload);
    console.log(`[bridge] await_reply delivered ticket=${ticketId}`);
  };

  addWatcher(ticket, waiter);
}

function handleSse(ticketId, res) {
  const ticket = tickets.get(ticketId);
  if (!ticket) {
    jsonResponse(res, 404, { error: `Ticket ${ticketId} not found` });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });

  const sendEvent = payload => {
    res.write(`event: reply\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    res.end();
  };

  if (ticket.response) {
    sendEvent({
      ticketId,
      status: ticket.status,
      response: ticket.response
    });
    return;
  }

  const timeout = setTimeout(() => {
    res.write(`event: timeout\n`);
    res.write(`data: {"ticketId":"${ticketId}"}\n\n`);
    res.end();
  }, DEFAULT_WAIT_MS);

  const waiter = payload => {
    clearTimeout(timeout);
    sendEvent(payload);
  };

  addWatcher(ticket, waiter);

  res.on('close', () => {
    clearTimeout(timeout);
    ticket.waiters?.delete(waiter);
  });
}

function handleListAgents(req, res, searchParams) {
  const type = searchParams.get('type');
  const status = searchParams.get('status');
  const results = listAgents({ type, status });
  jsonResponse(res, 200, results);
}

function handleHeartbeat(agentId, req, res) {
  touchAgent(agentId);
  jsonResponse(res, 204, null);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { pathname, searchParams } = url;

  if (req.method === 'POST' && pathname === '/agents/register') {
    handleRegister(req, res);
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/agents/') && pathname.endsWith('/send')) {
    const [, , agentId] = pathname.split('/');
    handleSend(agentId, req, res);
    return;
  }

  if (req.method === 'POST' && pathname === '/replies') {
    handleReply(req, res);
    return;
  }

  if (req.method === 'GET' && pathname.startsWith('/replies/') && !pathname.endsWith('/stream')) {
    const ticketId = pathname.split('/')[2];
    const waitMs = Number(searchParams.get('waitMs'));
    handleGetReply(ticketId, req, res, Number.isFinite(waitMs) ? waitMs : undefined);
    return;
  }

  if (req.method === 'GET' && pathname.endsWith('/stream') && pathname.startsWith('/replies/')) {
    const ticketId = pathname.split('/')[2];
    handleSse(ticketId, res);
    return;
  }

  if (req.method === 'GET' && pathname === '/agents') {
    handleListAgents(req, res, searchParams);
    return;
  }

  if (req.method === 'POST' && pathname.startsWith('/agents/') && pathname.endsWith('/heartbeat')) {
    const [, , agentId] = pathname.split('/');
    handleHeartbeat(agentId, req, res);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not Found' }));
});

server.listen(PORT, HOST, () => {
  console.log(`[bridge] broker listening on http://${HOST}:${PORT}`);
});

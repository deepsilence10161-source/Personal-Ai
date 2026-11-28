import express from 'express';
import http from 'node:http';
import { config } from './config.js';
import { bridge } from './bridge.js';
import { ensureDataDir, flushUsage } from './key-store.js';
import { pruneLogs, logEvent } from './logger.js';
import { api, bearerAuth } from './api.js';
import { buildMcpHandler } from './mcp.js';
import { statusOf } from './status.js';
import { recoverTasks } from './tasks.js';

ensureDataDir();
pruneLogs();
recoverTasks();  // अटके workflow-टास्क → paused (crash-recovery)

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

const mcpHandler = await buildMcpHandler();
app.use('/mcp', bearerAuth, (req, res) => mcpHandler(req, res));

app.use('/', api);

// रूट जानकारी (बिना कुंजी)
app.get('/', (req, res) => {
  res.json({
    service: 'mab', version: config.version,
    endpoints: { health: 'GET /v1/health (public)', api: '/v1/* (Bearer key)', mcp: 'POST /mcp (Bearer key, Streamable HTTP)', appWs: '/app?token=<APP_TOKEN> (WebSocket)' },
  });
});

app.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'अज्ञात मार्ग' } }));

// त्रुटि-हैंडलर (JSON parser त्रुटियाँ सहित)
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    return res.status(400).json({ error: { code: 'VALIDATION', message: 'JSON body अमान्य या बहुत बड़ा' } });
  }
  logEvent('server_error', { message: err?.message });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'आंतरिक त्रुटि' } });
});

const server = http.createServer(app);
server.headersTimeout = 30_000;
server.requestTimeout = 45_000;
bridge.attach(server);

server.listen(config.port, config.bindHost, () => {
  logEvent('server_start', { port: config.port, host: config.bindHost, version: config.version, deviceConnected: bridge.connected });
  console.log(`MAB v${config.version} → http://${config.bindHost}:${config.port}  (MCP: /mcp, App WS: /app)`);
});

process.on('unhandledRejection', (e) => logEvent('unhandled_rejection', { message: e?.message || String(e) }));
process.on('uncaughtException', (e) => { logEvent('uncaught_exception', { message: e?.message || String(e) }); });

setInterval(() => flushUsage(), 20_000).unref();

process.on('SIGTERM', () => { logEvent('server_stop', {}); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
process.on('SIGINT', () => { logEvent('server_stop', {}); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });

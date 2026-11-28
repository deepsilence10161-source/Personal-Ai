// MCP क्लाइंट डिबग: node tests/mcp-debug.mjs <SECRET>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const KEY = process.argv[2];
const c = new Client({ name: 'dbg', version: '1.0' });
const t = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:8917/mcp'), {
  requestInit: { headers: { authorization: `Bearer ${KEY}` } },
});
try {
  await c.connect(t);
  console.log('CONNECTED', JSON.stringify(c.getServerVersion()));
  const tools = await c.listTools();
  console.log('TOOLS', tools.tools.length, tools.tools.map((x) => x.name).join(','));
} catch (e) {
  console.log('ERR msg:', e.message);
  console.log('ERR stack:', e.stack?.split('\n').slice(0, 6).join('\n'));
  if (e.cause) console.log('ERR cause:', e.cause.message, e.cause.stack?.split('\n').slice(0, 10).join('\n'));
}
process.exit(0);

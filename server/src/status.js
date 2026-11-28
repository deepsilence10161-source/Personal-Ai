import { config } from './config.js';
import { bridge } from './bridge.js';
import { activeKeyCount, flushUsage } from './key-store.js';
import { taskStats } from './tasks.js';
import { memoryStats } from './memory.js';

// /v1/status और mab_status दोनों के लिए साझा स्थिति-निर्माता
export async function statusOf() {
  flushUsage();
  return {
    server: { version: config.version, uptimeSec: Math.round(process.uptime()) },
    device: {
      connected: bridge.connected,
      info: bridge.deviceInfo,
      lastSeenAt: bridge.lastSeenAt,
      lastForeground: bridge.lastForeground,
      panic: bridge.panic,
    },
    task: bridge.task ? { app: bridge.task.app, startedAt: bridge.task.startedAt, startedBy: bridge.task.startedBy } : null,
    keys: { active: activeKeyCount() },
    engine: { tasks: taskStats(), memory: memoryStats() },
    stats: { wsConnects: bridge.stats.wsConnects, deviceOps: bridge.stats.ops, deviceOpsFailed: bridge.stats.opsFailed },
  };
}

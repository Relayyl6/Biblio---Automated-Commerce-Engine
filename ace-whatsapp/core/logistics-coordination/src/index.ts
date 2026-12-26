export * from './worker.js';
export * from './types.js';
export * from './router.js';
export * from './notifier.js';
export { buildLogisticsWebhook } from './webhook.js';

import { pathToFileURL } from 'node:url';
import { buildLogisticsWebhook } from './webhook.js';

// Auto-start if run directly (cross-platform Windows & POSIX safe)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = buildLogisticsWebhook();
  app.listen({ port: 4002, host: '0.0.0.0' }).then((address) => {
    console.log(`Logistics Webhook listening on ${address}`);
  }).catch(err => {
    console.error('Error starting Logistics Webhook', err);
    process.exit(1);
  });
}


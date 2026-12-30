import 'dotenv/config';
import { requireDatabaseUrl } from './_lib';

const target = new URL(requireDatabaseUrl());
if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
    target.pathname !== '/bengkel_workshop_dev' || target.search || target.hash) {
  throw Error('Mode lokal hanya untuk bengkel_workshop_dev di localhost tanpa parameter URL.');
}
Object.assign(process.env, {
  NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '3100',
  APP_URL: 'http://127.0.0.1:3100', COOKIE_SECURE: 'false',
  SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
  IMAP_HOST: '', IMAP_USER: '', IMAP_PASS: '', IMAP_INTERVAL_MINUTES: '0',
  WA_SCHEDULER_ENABLED: 'false', WA_WEBHOOK_SECRET: '',
  WAHA_URL: '', WAHA_API_KEY: '', EVOLUTION_API_URL: '', EVOLUTION_API_KEY: '',
  OLLAMA_MODEL: '',
});

if (process.argv[2] === 'seed') {
  require('./seed');
} else if (process.argv[2] === 'demo') {
  require('./demo-projects');
} else if (process.argv[2] === 'start') {
  if (process.env.WA_TEST_NUMBER) {
    const gateway = require('../src/lib/wa-gateway');
    const { enqueueWahaWebhook } = require('../src/services/wa-inbound');
    require('./wa-test.cjs').setup(process.env.WA_TEST_NUMBER, enqueueWahaWebhook)
      .then((adapter: unknown) => {
        gateway.installTestGateway(adapter);
        require('../src/server/index');
      });
  } else {
    require('../src/server/index');
  }
} else {
  throw Error('Gunakan seed, demo atau start.');
}

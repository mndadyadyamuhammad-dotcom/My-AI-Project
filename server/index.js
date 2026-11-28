import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { config, describeConfig } from './lib/env.js';
import { createStore } from './lib/store.js';
import { createAuthMiddleware } from './lib/auth.js';
import { toPublicError } from './lib/errors.js';
import { authRoutes } from './routes/auth.js';
import { studioRoutes } from './routes/studio.js';
import { adminRoutes } from './routes/admin.js';

const store = await createStore();
const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

app.get('/healthz', (req, res) => {
  res.json({ ok: true, store: store.mode, generationConfigured: config.generationConfigured });
});

app.use('/api', createAuthMiddleware(store));
app.use('/api/auth', authRoutes(store));
app.use('/api/admin', adminRoutes(store));
app.use('/api', studioRoutes(store));

app.use('/api', (req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Unknown API route.' } });
});

const distDir = path.join(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '1y', immutable: true }));
  app.use(express.static(distDir, { index: false, maxAge: 0 }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .status(200)
      .type('html')
      .send(
        '<h1>Abumusa AI</h1><p>The interface has not been built yet. Run <code>npm run build</code> and restart the server, or use <code>npm run dev</code> for the development client.</p>'
      );
  });
}

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  const publicError = toPublicError(error);
  if (publicError.status >= 500) {
    console.error('[api]', error?.code || '', error?.message || error);
  }
  res.status(publicError.status).json({
    error: {
      code: publicError.code,
      message: publicError.message,
      details: publicError.details,
      retryable: publicError.retryable
    }
  });
});

app.listen(config.port, '0.0.0.0', () => {
  const info = describeConfig();
  console.log(`Abumusa AI listening on http://0.0.0.0:${config.port}`);
  console.log(`  auth + data: ${info.authMode}${store.needsSetup ? ' (schema setup required)' : ''}`);
  console.log(`  video model: ${config.veoModel}${config.generationConfigured ? '' : ' (GEMINI_API_KEY missing)'}`);
  if (config.demoMode) console.log('  demo mode: ON — generated clips are placeholders, not real Veo output');
});

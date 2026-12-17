import express, { type NextFunction, type Request, type Response } from 'express';
import { apiRouter } from './routes.ts';

/**
 * Creates the Express application hosting all `/api/*` endpoints.
 * Shared by both local Node/Vite (`server.ts`) and Vercel Serverless (`api/index.ts`).
 */
export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Allow same-origin requests and optional cross-origin preview/frontend deployments
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-groq-key, x-groq-model'
    );

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Skip express.json() only if a serverless host wrapper already consumed the stream and parsed req.body
  const jsonParser = express.json({ limit: '2mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.readableEnded && req.body !== undefined) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.use('/api', apiRouter);

  // Return JSON 404 for unmatched API endpoints instead of HTML fallback
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Return JSON for malformed JSON bodies or unexpected unhandled errors
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal server error.',
    });
  });

  return app;
}

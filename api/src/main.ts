import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { AppModule, ObserveInstrument } from './app.module.js';

const app = await NestFactory.create(AppModule, { instrument: ObserveInstrument });
app.setGlobalPrefix('api');
// the web app calls the API from the server, so no browser origin needs CORS
// Vercel calls the exported handler; everywhere else we listen on a port
if (process.env.VERCEL) await app.init();
else await app.listen(process.env.PORT ?? 4000);

export default function handler(req: IncomingMessage, res: ServerResponse) {
  app.getHttpAdapter().getInstance()(req, res);
}

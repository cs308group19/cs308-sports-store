import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';
import { InvoicesService } from './invoices/invoices.service.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  await app.listen(
    app
      .get<ConfigService<Env, true>>(ConfigService)
      .get('PORT', { infer: true }),
  );
  // Invoices whose email never left (the server stopped between the order and the email) go now.
  void app.get(InvoicesService, { strict: false }).resendStalePending();
}
await bootstrap();

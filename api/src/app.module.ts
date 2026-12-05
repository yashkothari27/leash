import { Module } from '@nestjs/common';
import { createObserveModule } from '@nestjs/observe';
import { AgentsController } from './agents/agents.controller.js';
import { ChainService } from './chain/chain.service.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    // Telemetry stays off until `npx @nestjs/observe link` writes OBSERVE_APP_KEY into .env.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'leash-api',
    }),
  ],
  controllers: [AgentsController],
  providers: [ChainService],
})
export class AppModule {}

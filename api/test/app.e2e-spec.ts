// Needs the local chain: run ../demo-up.sh first (anvil + deploy + a few agent trades).
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('Leash API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('lists the deployed agent', async () => {
    const res = await request(app.getHttpServer()).get('/api/agents').expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].mandate.active).toBe(true);
  });

  it('404s an address that is not ours', () =>
    request(app.getHttpServer()).get('/api/agents/0x0000000000000000000000000000000000000001').expect(404));

  it('blocks every rogue-agent attack on chain', async () => {
    const [{ vault }] = (await request(app.getHttpServer()).get('/api/agents')).body;
    const res = await request(app.getHttpServer()).post(`/api/agents/${vault}/attacks`).expect(201);
    for (const a of res.body) expect(a.reason).toBe(a.expect);
  });

  afterAll(async () => {
    await app.close();
  });
});

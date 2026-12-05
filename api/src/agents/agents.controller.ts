import { Controller, Get, Param, Post } from '@nestjs/common';
import { ChainService } from '../chain/chain.service.js';

@Controller('agents')
export class AgentsController {
  constructor(private readonly chain: ChainService) {}

  @Get()
  async list() {
    // ponytail: one stack = the deployed vault + an optional Bloxchain-governed one; a registry comes with multi-agent support
    return Promise.all(this.chain.vaults.map(async (vault) => {
      const [o, t] = await Promise.all([this.chain.overview(vault), this.chain.trades(vault)]);
      return { vault, name: this.name(vault), paused: o.paused, price: o.price,
        mandate: o.mandate, score: t.score, total: t.total, logSource: t.logSource };
    }));
  }

  private name(vault: string) {
    const ens = process.env.AGENT_ENS ?? 'alpha.leash.eth';
    // one display name per vault, in the order the deploy script creates them
    const i = this.chain.dep.vaults ? this.chain.vaults.indexOf(vault as `0x${string}`) : -1;
    if (i >= 0 && vault !== this.chain.governed) return ['Balanced', 'Cautious', 'Active', 'Strict'][i] ?? `Agent ${i + 1}`;
    return vault === this.chain.governed ? `governed.${ens.split('.').slice(1).join('.') || 'leash.eth'}` : ens;
  }

  @Get(':vault')
  async one(@Param('vault') raw: string) {
    const vault = this.chain.vaultOrThrow(raw);
    const [o, t] = await Promise.all([this.chain.overview(vault), this.chain.trades(vault)]);
    return { name: this.name(vault), ...o, ...t };
  }

  @Post(':vault/attacks')
  attacks(@Param('vault') raw: string) {
    return this.chain.attacks(this.chain.vaultOrThrow(raw));
  }
}

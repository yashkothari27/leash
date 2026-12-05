import { blockRanges } from '../chain/chain.service.js';
import { NotFoundException } from '@nestjs/common';
import { ChainService, decisionId } from '../chain/chain.service.js';

describe('ChainService', () => {
  it('matches agent/hcs.ts hashing: key order ignored, edits detected', () => {
    const d = { b: 1, a: { y: 2, x: 1 } };
    expect(decisionId(d)).toBe(decisionId({ a: { x: 1, y: 2 }, b: 1 }));
    expect(decisionId(d)).not.toBe(decisionId({ ...d, b: 2 }));
  });

  it('refuses vaults outside the deployment', () => {
    const svc = Object.create(ChainService.prototype) as ChainService;
    Object.assign(svc, { vaults: ['0xB7f8BC63BbcaD18155201308C8f3540b07f84F5e', '0x09635f643e140090a9a8dcd712ed6285858cebef'] });
    expect(() => svc.vaultOrThrow('0x0000000000000000000000000000000000000001')).toThrow(NotFoundException);
    expect(() => svc.vaultOrThrow('not-an-address')).toThrow(NotFoundException);
    expect(svc.vaultOrThrow('0xb7f8bc63bbcad18155201308c8f3540b07f84f5e')).toBe('0xB7f8BC63BbcaD18155201308C8f3540b07f84F5e');
    expect(svc.vaultOrThrow('0x09635F643e140090A9A8Dcd712eD6285858ceBef')).toBe('0x09635f643e140090a9a8dcd712ed6285858cebef'); // governed vault
  });
});

describe('blockRanges', () => {
  it('covers every block once, never more than the limit', () => {
    expect(blockRanges(10n, 25n, 10n)).toEqual([{ fromBlock: 10n, toBlock: 19n }, { fromBlock: 20n, toBlock: 25n }]);
    expect(blockRanges(10n, 19n, 10n)).toHaveLength(1);
    expect(blockRanges(11n, 10n)).toEqual([]);
  });
});

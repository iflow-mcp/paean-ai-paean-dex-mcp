#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BaseChainProvider } from './chains/base.js';
import { SolanaChainProvider } from './chains/solana.js';
import type { ChainId, ChainConfig, ChainProvider } from './chains/types.js';
import { createServer } from './server.js';

function env(key: string): string | undefined {
  return process.env[key];
}

function buildProviders(): Map<ChainId, ChainProvider> {
  const network = (env('DEX_NETWORK') ?? 'mainnet') as 'mainnet' | 'testnet';
  const providers = new Map<ChainId, ChainProvider>();

  const baseConfig: ChainConfig = {
    network,
    rpcUrl: env('DEX_RPC_URL_BASE'),
    privateKey: env('DEX_PRIVATE_KEY_BASE'),
    slippageBps: env('DEX_SLIPPAGE_BPS') ? parseInt(env('DEX_SLIPPAGE_BPS')!, 10) : undefined,
  };

  const solanaConfig: ChainConfig = {
    network,
    rpcUrl: env('DEX_RPC_URL_SOLANA'),
    privateKey: env('DEX_PRIVATE_KEY_SOLANA'),
    slippageBps: env('DEX_SLIPPAGE_BPS') ? parseInt(env('DEX_SLIPPAGE_BPS')!, 10) : undefined,
  };

  // Both providers work in read-only mode without a private key
  providers.set('base', new BaseChainProvider(baseConfig));
  providers.set('solana', new SolanaChainProvider(solanaConfig));

  return providers;
}

async function main() {
  const providers = buildProviders();
  const defaultChain = (env('DEX_DEFAULT_CHAIN') ?? 'base') as ChainId;
  const defaultSlippageBps = env('DEX_SLIPPAGE_BPS') ? parseInt(env('DEX_SLIPPAGE_BPS')!, 10) : 50;

  if (!providers.has(defaultChain)) {
    console.error(`Default chain "${defaultChain}" is not available.`);
    process.exit(1);
  }

  const server = createServer(providers, defaultChain, defaultSlippageBps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Fatal error starting paean-dex-mcp:', err);
  process.exit(1);
});

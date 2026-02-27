#!/usr/bin/env node
/**
 * End-to-end testnet integration test for paean-dex-mcp.
 *
 * Usage:
 *   DEX_PRIVATE_KEY_BASE=0x...   node scripts/test-mcp.mjs [--chain base]
 *   DEX_PRIVATE_KEY_SOLANA=...   node scripts/test-mcp.mjs --chain solana
 *
 * What it tests:
 *   1. list_common_tokens     — no network call, always works
 *   2. get_wallet_address     — reads configured wallet
 *   3. get_token_balance      — native balance (ETH/SOL)
 *   4. get_token_balance      — USDC token balance
 *   5. get_token_price        — USDC price (should be ~1.00)
 *   6. get_token_price        — native token price (ETH/SOL)
 *   7. get_swap_quote         — quote for native → USDC (read-only)
 *   8. execute_swap           — swap (skipped if balance too low or no key)
 *   9. get_transaction_status — verifies the swap tx
 *
 * Note: Tests 8-9 require a funded testnet wallet.
 *   Base Sepolia faucet:  https://faucet.base.org
 *   Solana devnet faucet: https://faucet.solana.com
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(__dirname, '..', 'dist', 'index.js');

const CHAIN = process.argv.includes('--chain')
  ? process.argv[process.argv.indexOf('--chain') + 1]
  : 'base';

if (!['base', 'solana'].includes(CHAIN)) {
  console.error(`Invalid chain: ${CHAIN}. Use 'base' or 'solana'.`);
  process.exit(1);
}

// ── Token addresses (testnet) ─────────────────────────────────────────────────

const TOKENS = {
  base: {
    native: '0x4200000000000000000000000000000000000006', // WETH
    usdc: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',   // USDC on Base Sepolia
    nativeSymbol: 'ETH',
  },
  solana: {
    native: 'So11111111111111111111111111111111111111112',  // Wrapped SOL
    usdc: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',  // USDC on devnet
    nativeSymbol: 'SOL',
  },
};

const T = TOKENS[CHAIN];

// ── Helpers ───────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;
let skipped = 0;

function ok(label, value) {
  console.log(`  ✓ ${label}`);
  if (value !== undefined) {
    const lines = JSON.stringify(value, null, 2).split('\n');
    for (const line of lines.slice(0, 8)) {
      console.log(`    ${line}`);
    }
    if (lines.length > 8) console.log(`    ... (${lines.length - 8} more lines)`);
  }
  passed++;
}

function fail(label, msg) {
  console.error(`  ✗ ${label}: ${msg}`);
  failed++;
}

function skip(label, reason) {
  console.log(`  ⚠ ${label}: ${reason}`);
  skipped++;
}

async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(result.content[0]?.text || 'Unknown error');
  }
  return JSON.parse(result.content[0].text);
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log('='.repeat(60));
  console.log(`  paean-dex-mcp Testnet Integration Test`);
  console.log(`  Chain: ${CHAIN.toUpperCase()} (testnet)`);
  console.log('='.repeat(60));
  console.log();

  // Spawn MCP server
  const transport = new StdioClientTransport({
    command: 'node',
    args: [serverPath],
    env: {
      ...process.env,
      DEX_NETWORK: 'testnet',
      DEX_DEFAULT_CHAIN: CHAIN,
    },
  });

  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(transport);
  console.log('Connected to MCP server.\n');

  // ── Test 1: list_common_tokens ────────────────────────────────────────────
  console.log('Test 1: list_common_tokens');
  try {
    const result = await callTool(client, 'list_common_tokens', { chain: CHAIN });
    if (result.tokens && result.tokens.length > 0) {
      ok(`found ${result.tokens.length} tokens for ${CHAIN}`, result.tokens.slice(0, 3));
    } else {
      fail('list_common_tokens', 'no tokens returned');
    }
  } catch (e) {
    fail('list_common_tokens', e.message);
  }
  console.log();

  // ── Test 2: get_wallet_address ────────────────────────────────────────────
  console.log('Test 2: get_wallet_address');
  let walletAddress;
  try {
    const result = await callTool(client, 'get_wallet_address', { chain: CHAIN });
    walletAddress = result.address;
    if (!walletAddress || walletAddress.includes('Not configured')) {
      ok('read-only mode (no private key set)', result);
      walletAddress = null;
    } else {
      ok(`address: ${walletAddress}`);
    }
  } catch (e) {
    fail('get_wallet_address', e.message);
  }
  console.log();

  // For balance checks, use a known public address if no wallet configured
  const queryAddress = walletAddress || (
    CHAIN === 'base'
      ? '0x4200000000000000000000000000000000000006'
      : 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  );

  // ── Test 3: get_token_balance (native) ────────────────────────────────────
  console.log(`Test 3: get_token_balance (native ${T.nativeSymbol})`);
  let nativeBalance = 0;
  try {
    const result = await callTool(client, 'get_token_balance', {
      chain: CHAIN,
      wallet_address: queryAddress,
    });
    nativeBalance = parseFloat(result.formattedAmount);
    ok(`balance: ${result.formattedAmount} ${result.symbol}`, { wallet: result.walletAddress });
  } catch (e) {
    fail(`get_token_balance (${T.nativeSymbol})`, e.message);
  }
  console.log();

  // ── Test 4: get_token_balance (USDC) ──────────────────────────────────────
  console.log('Test 4: get_token_balance (USDC)');
  let usdcBalance = 0;
  try {
    const result = await callTool(client, 'get_token_balance', {
      chain: CHAIN,
      wallet_address: queryAddress,
      token_address: T.usdc,
    });
    usdcBalance = parseFloat(result.formattedAmount);
    ok(`balance: ${result.formattedAmount} ${result.symbol}`);
  } catch (e) {
    fail('get_token_balance (USDC)', e.message);
  }
  console.log();

  // ── Test 5: get_token_price (USDC should be ~1.00) ────────────────────────
  console.log('Test 5: get_token_price (USDC ≈ $1.00)');
  try {
    const result = await callTool(client, 'get_token_price', {
      chain: CHAIN,
      token_address: T.usdc,
    });
    const price = parseFloat(result.priceUsd);
    if (Math.abs(price - 1.0) < 0.05) {
      ok(`USDC price: $${result.priceUsd} ✓`, { source: result.source });
    } else {
      fail('USDC price', `expected ~1.00, got ${result.priceUsd}`);
    }
  } catch (e) {
    fail('get_token_price (USDC)', e.message);
  }
  console.log();

  // ── Test 6: get_token_price (native token) ────────────────────────────────
  console.log(`Test 6: get_token_price (${T.nativeSymbol})`);
  try {
    const result = await callTool(client, 'get_token_price', {
      chain: CHAIN,
      token_address: T.native,
    });
    const price = parseFloat(result.priceUsd);
    if (price > 0) {
      ok(`${result.symbol} price: $${result.priceUsd}`, { source: result.source });
    } else {
      fail(`${T.nativeSymbol} price`, `got ${result.priceUsd}`);
    }
  } catch (e) {
    fail(`get_token_price (${T.nativeSymbol})`, e.message);
  }
  console.log();

  // ── Test 7: get_swap_quote (native → USDC) ────────────────────────────────
  console.log(`Test 7: get_swap_quote (0.001 ${T.nativeSymbol} → USDC)`);
  let quoteResult;
  try {
    quoteResult = await callTool(client, 'get_swap_quote', {
      chain: CHAIN,
      input_token: T.native,
      output_token: T.usdc,
      input_amount: '0.001',
      slippage_bps: 100,
    });
    ok(`quote: 0.001 ${T.nativeSymbol} → ${quoteResult.outputAmount} USDC`, {
      priceImpact: `${quoteResult.priceImpactPct}%`,
      minOutput: quoteResult.minOutputAmount,
      route: quoteResult.route.map(r => r.protocol).join(' → '),
    });
  } catch (e) {
    fail('get_swap_quote', e.message);
  }
  console.log();

  // ── Test 8: execute_swap (requires funded testnet wallet) ─────────────────
  console.log(`Test 8: execute_swap (0.001 ${T.nativeSymbol} → USDC)`);
  let swapTxHash;
  if (!walletAddress) {
    skip('execute_swap', 'no private key configured — set DEX_PRIVATE_KEY_BASE or DEX_PRIVATE_KEY_SOLANA');
  } else if (nativeBalance < 0.002) {
    skip('execute_swap', `balance too low (${nativeBalance} ${T.nativeSymbol}). Fund from testnet faucet.`);
    if (CHAIN === 'base') console.log('    Faucet: https://faucet.base.org');
    if (CHAIN === 'solana') console.log('    Faucet: https://faucet.solana.com');
  } else {
    try {
      const result = await callTool(client, 'execute_swap', {
        chain: CHAIN,
        input_token: T.native,
        output_token: T.usdc,
        input_amount: '0.001',
        slippage_bps: 100,
      });
      swapTxHash = result.tx_hash;
      ok(`swap executed!`, {
        swapped: result.swapped,
        tx: swapTxHash,
        explorer: result.explorer_url,
      });
    } catch (e) {
      fail('execute_swap', e.message);
    }
  }
  console.log();

  // ── Test 9: get_transaction_status ───────────────────────────────────────
  console.log('Test 9: get_transaction_status');
  if (swapTxHash) {
    console.log('  Waiting 5s for tx propagation...');
    await sleep(5000);
    try {
      const result = await callTool(client, 'get_transaction_status', {
        tx_hash: swapTxHash,
        chain: CHAIN,
      });
      if (result.status === 'confirmed') {
        ok('transaction confirmed', { block: result.blockNumber, gasUsed: result.gasUsed });
      } else if (result.status === 'pending') {
        ok('transaction pending (may need more time to confirm)');
      } else {
        fail('unexpected status', result.status);
      }
    } catch (e) {
      fail('get_transaction_status', e.message);
    }
  } else {
    skip('get_transaction_status', 'no swap was executed');
  }
  console.log();

  // ── Summary ───────────────────────────────────────────────────────────────
  console.log('='.repeat(60));
  console.log(`  Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log('='.repeat(60));

  await client.close();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});

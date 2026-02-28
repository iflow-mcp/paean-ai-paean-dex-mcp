import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ChainProvider, ChainId } from './chains/types.js';

const CHAIN_ENUM = z.enum(['base', 'solana']);

// ── Well-known tokens ─────────────────────────────────────────────────────────

const COMMON_TOKENS: Record<ChainId, Array<{ symbol: string; name: string; address: string; decimals: number }>> = {
  base: [
    { symbol: 'ETH',  name: 'Ether',           address: '0x4200000000000000000000000000000000000006', decimals: 18 },
    { symbol: 'USDC', name: 'USD Coin',         address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6  },
    { symbol: 'USDT', name: 'Tether USD',       address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', decimals: 6  },
    { symbol: 'DAI',  name: 'Dai Stablecoin',   address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', decimals: 18 },
    { symbol: 'WBTC', name: 'Wrapped Bitcoin',  address: '0x0555E30da8f98308EdB960aa94C0Db47230d2B9c', decimals: 8  },
    { symbol: 'cbBTC',name: 'Coinbase BTC',     address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', decimals: 8  },
    { symbol: 'wstETH',name:'Wrapped stETH',    address: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', decimals: 18 },
    { symbol: 'AERO', name: 'Aerodrome',        address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631', decimals: 18 },
    { symbol: 'BRETT', name:'Brett',            address: '0x532f27101965dd16442E59d40670FaF5eBB142E4', decimals: 18 },
    { symbol: 'TOSHI', name:'Toshi',            address: '0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4', decimals: 18 },
  ],
  solana: [
    { symbol: 'SOL',   name: 'Solana',            address: 'So11111111111111111111111111111111111111112',  decimals: 9  },
    { symbol: 'USDC',  name: 'USD Coin',           address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6  },
    { symbol: 'USDT',  name: 'Tether USD',         address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',  decimals: 6  },
    { symbol: 'JUP',   name: 'Jupiter',            address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',  decimals: 6  },
    { symbol: 'RAY',   name: 'Raydium',            address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',  decimals: 6  },
    { symbol: 'BONK',  name: 'Bonk',               address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',  decimals: 5  },
    { symbol: 'WIF',   name: 'dogwifhat',          address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',  decimals: 6  },
    { symbol: 'PYTH',  name: 'Pyth Network',       address: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',  decimals: 6  },
    { symbol: 'JITO',  name: 'Jito',               address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',  decimals: 9  },
    { symbol: 'mSOL',  name: 'Marinade staked SOL',address: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',  decimals: 9  },
  ],
};

// ── Server factory ────────────────────────────────────────────────────────────

export function createServer(
  providers: Map<ChainId, ChainProvider>,
  defaultChain: ChainId,
  defaultSlippageBps: number,
): McpServer {
  const server = new McpServer({
    name: 'paean-dex-mcp',
    version: '0.1.0',
  });

  function getProvider(chain?: ChainId): ChainProvider {
    const c = chain ?? defaultChain;
    const p = providers.get(c);
    if (!p) throw new Error(`Chain "${c}" is not configured.`);
    return p;
  }

  function ok(data: unknown) {
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    };
  }

  function err(message: string) {
    return {
      content: [{ type: 'text' as const, text: message }],
      isError: true as const,
    };
  }

  // ── Tool 1: get_wallet_address ──────────────────────────────────────────────

  server.tool(
    'get_wallet_address',
    'Get the configured wallet address(es) used for trading. Returns addresses for all configured chains, or a specific chain if requested. Addresses are safe to share; private keys are never exposed.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to get address for. Omit to get all configured chains.'),
    },
    async (args) => {
      if (args.chain) {
        const provider = getProvider(args.chain);
        const address = provider.getWalletAddress();
        return ok({
          chain: args.chain,
          address: address ?? 'Not configured (no private key set — read-only mode)',
        });
      }

      const wallets: Record<string, string> = {};
      for (const [chain, provider] of providers) {
        wallets[chain] = provider.getWalletAddress() ?? 'Not configured';
      }
      return ok(wallets);
    },
  );

  // ── Tool 2: get_token_balance ───────────────────────────────────────────────

  server.tool(
    'get_token_balance',
    'Get the token or native coin balance for any wallet address. For ERC20/SPL tokens provide the token contract/mint address. Omit token_address to get the native balance (ETH on Base, SOL on Solana). Omit wallet_address to use the configured wallet.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to query. Defaults to the configured default chain.'),
      wallet_address: z.string().optional().describe('Wallet address to check. Defaults to the configured wallet.'),
      token_address: z.string().optional().describe('Token contract address (ERC20) or mint address (SPL). Omit for native balance (ETH/SOL).'),
    },
    async (args) => {
      const provider = getProvider(args.chain);
      const wallet = args.wallet_address ?? provider.getWalletAddress();
      if (!wallet) {
        return err('No wallet address provided and no wallet configured for this chain.');
      }
      try {
        if (args.token_address) {
          const balance = await provider.getTokenBalance(wallet, args.token_address);
          return ok(balance);
        } else {
          const balance = await provider.getNativeBalance(wallet);
          return ok(balance);
        }
      } catch (e) {
        return err(`Error fetching balance: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 3: get_token_price ─────────────────────────────────────────────────

  server.tool(
    'get_token_price',
    'Get the current USD price of a token using on-chain DEX pricing. On Base, queries a USDC pair via Uniswap v3. On Solana, queries Jupiter price API. Use list_common_tokens to find token addresses.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to query. Defaults to the configured default chain.'),
      token_address: z.string().describe('Token contract/mint address to get the price for.'),
    },
    async (args) => {
      const provider = getProvider(args.chain);
      try {
        const price = await provider.getTokenPrice(args.token_address);
        return ok(price);
      } catch (e) {
        return err(`Error fetching price: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 4: get_swap_quote ──────────────────────────────────────────────────

  server.tool(
    'get_swap_quote',
    'Get a swap quote showing the expected output, price impact, route, and minimum received for a given trade. Always call this before execute_swap to verify the trade details. On Base uses Uniswap v3; on Solana uses Jupiter aggregator for optimal routing.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to quote on. Defaults to the configured default chain.'),
      input_token: z.string().describe('Input token address (contract address on Base, mint address on Solana). Use list_common_tokens for addresses.'),
      output_token: z.string().describe('Output token address.'),
      input_amount: z.string().describe('Human-readable input amount, e.g. "1.5" or "100".'),
      slippage_bps: z.number().int().min(1).max(5000).optional().describe('Slippage tolerance in basis points (1 bps = 0.01%). Default: 50 (0.5%). Max: 5000 (50%).'),
    },
    async (args) => {
      const provider = getProvider(args.chain);
      try {
        const quote = await provider.getSwapQuote(
          args.input_token,
          args.output_token,
          args.input_amount,
          args.slippage_bps ?? defaultSlippageBps,
        );
        return ok(quote);
      } catch (e) {
        return err(`Error fetching quote: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 5: execute_swap ────────────────────────────────────────────────────

  server.tool(
    'execute_swap',
    'Execute a token swap on the DEX. Requires a wallet: set DEX_PRIVATE_KEY_BASE/DEX_PRIVATE_KEY_SOLANA or DEX_MNEMONIC. Always call get_swap_quote first to confirm the trade details. Returns the transaction hash and explorer URL.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to swap on. Defaults to the configured default chain.'),
      input_token: z.string().describe('Input token address.'),
      output_token: z.string().describe('Output token address.'),
      input_amount: z.string().describe('Human-readable amount to swap, e.g. "1.5".'),
      slippage_bps: z.number().int().min(1).max(5000).optional().describe('Slippage tolerance in basis points. Default: 50 (0.5%).'),
      deadline_minutes: z.number().int().min(1).max(60).optional().describe('Transaction deadline in minutes. Default: 20.'),
    },
    async (args) => {
      const provider = getProvider(args.chain);
      if (!provider.getWalletAddress()) {
        return err(
          `No wallet configured for ${args.chain ?? defaultChain}. ` +
          `Set DEX_PRIVATE_KEY_BASE/DEX_PRIVATE_KEY_SOLANA or DEX_MNEMONIC environment variable.`,
        );
      }
      try {
        const result = await provider.executeSwap(
          args.input_token,
          args.output_token,
          args.input_amount,
          args.slippage_bps ?? defaultSlippageBps,
          args.deadline_minutes ?? 20,
        );
        return ok({
          success: true,
          tx_hash: result.txHash,
          chain: result.chain,
          from: result.from,
          swapped: `${result.inputAmount} ${result.inputSymbol} → ${result.outputAmount} ${result.outputSymbol}`,
          input_token: result.inputToken,
          output_token: result.outputToken,
          input_amount: result.inputAmount,
          output_amount: result.outputAmount,
          explorer_url: result.explorerUrl,
        });
      } catch (e) {
        return err(`Swap failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 6: get_transaction_status ─────────────────────────────────────────

  server.tool(
    'get_transaction_status',
    'Look up a transaction by its hash and return its confirmation status, block number, timestamp, and gas used. Useful for monitoring swap execution.',
    {
      tx_hash: z.string().describe('Transaction hash (hex on Base, base58 signature on Solana).'),
      chain: CHAIN_ENUM.optional().describe('Chain the transaction is on. Defaults to the configured default chain.'),
    },
    async (args) => {
      const provider = getProvider(args.chain);
      try {
        const status = await provider.getTransactionStatus(args.tx_hash);
        return ok(status);
      } catch (e) {
        return err(`Error fetching transaction: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );

  // ── Tool 7: list_common_tokens ──────────────────────────────────────────────

  server.tool(
    'list_common_tokens',
    'List commonly traded tokens with their contract/mint addresses and decimals for a given chain. Use this to find the correct address before calling get_swap_quote or execute_swap.',
    {
      chain: CHAIN_ENUM.optional().describe('Chain to list tokens for. Defaults to the configured default chain.'),
    },
    async (args) => {
      const chain = args.chain ?? defaultChain;
      const tokens = COMMON_TOKENS[chain];
      return ok({
        chain,
        note: 'These are well-known tokens. For other tokens, find the contract/mint address from a block explorer.',
        tokens,
      });
    },
  );

  return server;
}

import {
  createPublicClient,
  createWalletClient,
  http,
  parseUnits,
  formatUnits,
  encodeFunctionData,
  decodeFunctionResult,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { base, baseSepolia } from 'viem/chains';
import { privateKeyToAccount, mnemonicToAccount } from 'viem/accounts';
import type { HDAccount, PrivateKeyAccount } from 'viem/accounts';
import type {
  ChainConfig,
  ChainProvider,
  TokenBalance,
  NativeBalance,
  TokenPrice,
  DexQuote,
  SwapResult,
  TransactionStatus,
  RouteStep,
} from './types.js';
import { formatTokenAmount, parseTokenAmount } from './types.js';

// ── Contract addresses ────────────────────────────────────────────────────────

const MAINNET = {
  USDC: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as Address,
  WETH: '0x4200000000000000000000000000000000000006' as Address,
  QUOTER_V2: '0x3d4e44Eb1374240CE5F1B136B02d9923A30e1bfb' as Address,
  SWAP_ROUTER_02: '0x2626664c2603336E57B271c5C0b26F421741e481' as Address,
  UNIVERSAL_ROUTER: '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD' as Address,
};

const TESTNET = {
  USDC: '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as Address,
  WETH: '0x4200000000000000000000000000000000000006' as Address,
  QUOTER_V2: '0xC5290058841028F1614F3A6F0F5816cAd0df5E27' as Address,
  SWAP_ROUTER_02: '0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4' as Address,
  UNIVERSAL_ROUTER: '0x050E797f3625EC8785265e1d9BDd4799b97528A1' as Address,
};

// ── ABIs (minimal) ────────────────────────────────────────────────────────────

const ERC20_ABI = [
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    name: 'decimals',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    name: 'symbol',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    name: 'name',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    name: 'approve',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

const QUOTER_V2_ABI = [
  {
    name: 'quoteExactInputSingle',
    type: 'function',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'amountIn', type: 'uint256' },
          { name: 'fee', type: 'uint24' },
          { name: 'sqrtPriceLimitX96', type: 'uint160' },
        ],
      },
    ],
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'sqrtPriceX96After', type: 'uint160' },
      { name: 'initializedTicksCrossed', type: 'uint32' },
      { name: 'gasEstimate', type: 'uint256' },
    ],
  },
] as const;

const SWAP_ROUTER_02_ABI = [
  {
    name: 'exactInputSingle',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'fee', type: 'uint24' },
          { name: 'recipient', type: 'address' },
          { name: 'amountIn', type: 'uint256' },
          { name: 'amountOutMinimum', type: 'uint256' },
          { name: 'sqrtPriceLimitX96', type: 'uint160' },
        ],
      },
    ],
    outputs: [{ name: 'amountOut', type: 'uint256' }],
  },
] as const;

// ── Fee tiers to try (in order of liquidity on Base) ─────────────────────────

const FEE_TIERS = [500, 3000, 100, 10000] as const;
type FeeTier = (typeof FEE_TIERS)[number];

// ── Provider ──────────────────────────────────────────────────────────────────

export class BaseChainProvider implements ChainProvider {
  readonly chainId = 'base' as const;
  private publicClient: PublicClient;
  private walletClient?: WalletClient;
  private account?: PrivateKeyAccount | HDAccount;
  private addrs: typeof MAINNET;
  private network: 'mainnet' | 'testnet';

  constructor(config: ChainConfig) {
    this.network = config.network;
    this.addrs = config.network === 'mainnet' ? MAINNET : TESTNET;
    const chain = config.network === 'mainnet' ? base : baseSepolia;
    const rpcUrl = config.rpcUrl ?? (config.network === 'mainnet'
      ? 'https://mainnet.base.org'
      : 'https://sepolia.base.org');

    this.publicClient = createPublicClient({
      chain,
      transport: http(rpcUrl),
    }) as PublicClient;

    if (config.privateKey) {
      const pk = config.privateKey.startsWith('0x')
        ? config.privateKey as Hex
        : `0x${config.privateKey}` as Hex;
      this.account = privateKeyToAccount(pk);
    } else if (config.mnemonic) {
      const path = (config.hdPath ?? "m/44'/60'/0'/0/0") as `m/44'/60'/${string}`;
      this.account = mnemonicToAccount(config.mnemonic, { path });
    }

    if (this.account) {
      this.walletClient = createWalletClient({
        account: this.account,
        chain,
        transport: http(rpcUrl),
      });
    }
  }

  getWalletAddress(): string | undefined {
    return this.account?.address;
  }

  // ── Token metadata ──────────────────────────────────────────────────────────

  private async getTokenDecimals(token: Address): Promise<number> {
    if (token.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee') {
      return 18;
    }
    const result = await this.publicClient.readContract({
      address: token,
      abi: ERC20_ABI,
      functionName: 'decimals',
    });
    return Number(result);
  }

  private async getTokenSymbol(token: Address): Promise<string> {
    if (token.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee') {
      return 'ETH';
    }
    try {
      const result = await this.publicClient.readContract({
        address: token,
        abi: ERC20_ABI,
        functionName: 'symbol',
      });
      return result as string;
    } catch {
      return token.slice(0, 6) + '...';
    }
  }

  // ── Balances ────────────────────────────────────────────────────────────────

  async getTokenBalance(walletAddress: string, tokenAddress: string): Promise<TokenBalance> {
    const token = tokenAddress as Address;
    const wallet = walletAddress as Address;

    const [rawAmount, decimals, symbol] = await Promise.all([
      this.publicClient.readContract({
        address: token,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [wallet],
      }),
      this.getTokenDecimals(token),
      this.getTokenSymbol(token),
    ]);

    return {
      chain: 'base',
      walletAddress,
      tokenAddress,
      symbol,
      decimals,
      rawAmount: rawAmount.toString(),
      formattedAmount: formatTokenAmount(rawAmount as bigint, decimals),
    };
  }

  async getNativeBalance(walletAddress: string): Promise<NativeBalance> {
    const rawAmount = await this.publicClient.getBalance({
      address: walletAddress as Address,
    });

    return {
      chain: 'base',
      walletAddress,
      symbol: 'ETH',
      decimals: 18,
      rawAmount: rawAmount.toString(),
      formattedAmount: formatTokenAmount(rawAmount, 18),
    };
  }

  // ── Pricing ─────────────────────────────────────────────────────────────────

  async getTokenPrice(tokenAddress: string): Promise<TokenPrice> {
    const token = tokenAddress as Address;
    const usdc = this.addrs.USDC;
    const symbol = await this.getTokenSymbol(token);

    if (token.toLowerCase() === usdc.toLowerCase()) {
      return { chain: 'base', tokenAddress, symbol: 'USDC', priceUsd: '1.00', source: 'fixed' };
    }

    const decimals = await this.getTokenDecimals(token);
    const oneUnit = parseUnits('1', decimals);
    const usdcDecimals = 6;

    const quote = await this.tryQuote(token, usdc, oneUnit);
    if (quote === null) {
      throw new Error(`No Uniswap v3 pool found for ${symbol}/USDC on Base ${this.network}`);
    }

    const priceUsd = formatUnits(quote.amountOut, usdcDecimals);
    return {
      chain: 'base',
      tokenAddress,
      symbol,
      priceUsd,
      source: `uniswap-v3 (fee ${quote.fee}bps)`,
    };
  }

  // ── Quotes ──────────────────────────────────────────────────────────────────

  private async tryQuote(
    tokenIn: Address,
    tokenOut: Address,
    amountIn: bigint,
  ): Promise<{ amountOut: bigint; fee: number; priceImpactPct: string } | null> {
    for (const fee of FEE_TIERS) {
      try {
        const result = await this.publicClient.simulateContract({
          address: this.addrs.QUOTER_V2,
          abi: QUOTER_V2_ABI,
          functionName: 'quoteExactInputSingle',
          args: [
            {
              tokenIn,
              tokenOut,
              amountIn,
              fee,
              sqrtPriceLimitX96: 0n,
            },
          ],
        });
        const [amountOut] = result.result as [bigint, bigint, number, bigint];
        return { amountOut, fee, priceImpactPct: '0.00' };
      } catch {
        continue;
      }
    }
    return null;
  }

  async getSwapQuote(
    inputToken: string,
    outputToken: string,
    inputAmount: string,
    slippageBps = 50,
  ): Promise<DexQuote> {
    const tokenIn = inputToken as Address;
    const tokenOut = outputToken as Address;

    const [inDecimals, outDecimals, inSymbol, outSymbol] = await Promise.all([
      this.getTokenDecimals(tokenIn),
      this.getTokenDecimals(tokenOut),
      this.getTokenSymbol(tokenIn),
      this.getTokenSymbol(tokenOut),
    ]);

    const amountIn = parseTokenAmount(inputAmount, inDecimals);
    const quote = await this.tryQuote(tokenIn, tokenOut, amountIn);

    if (!quote) {
      throw new Error(
        `No liquidity found for ${inSymbol}→${outSymbol} on Base ${this.network}. ` +
        `Ensure both tokens have a Uniswap v3 pool.`,
      );
    }

    const minOut = (quote.amountOut * BigInt(10000 - slippageBps)) / 10000n;
    const route: RouteStep[] = [{
      protocol: `uniswap-v3-${quote.fee}`,
      inputToken,
      outputToken,
    }];

    return {
      chain: 'base',
      inputToken,
      inputSymbol: inSymbol,
      outputToken,
      outputSymbol: outSymbol,
      inputAmount,
      outputAmount: formatTokenAmount(quote.amountOut, outDecimals),
      minOutputAmount: formatTokenAmount(minOut, outDecimals),
      priceImpactPct: quote.priceImpactPct,
      slippageBps,
      route,
      feeBps: quote.fee,
    };
  }

  // ── Execute swap ────────────────────────────────────────────────────────────

  async executeSwap(
    inputToken: string,
    outputToken: string,
    inputAmount: string,
    slippageBps = 50,
    deadlineMinutes = 20,
  ): Promise<SwapResult> {
    if (!this.walletClient || !this.account) {
      throw new Error('No wallet configured. Set DEX_PRIVATE_KEY_BASE or DEX_MNEMONIC to execute swaps.');
    }

    const tokenIn = inputToken as Address;
    const tokenOut = outputToken as Address;

    const [inDecimals, outDecimals, inSymbol, outSymbol] = await Promise.all([
      this.getTokenDecimals(tokenIn),
      this.getTokenDecimals(tokenOut),
      this.getTokenSymbol(tokenIn),
      this.getTokenSymbol(tokenOut),
    ]);

    const amountIn = parseTokenAmount(inputAmount, inDecimals);

    // Find best fee tier
    const quote = await this.tryQuote(tokenIn, tokenOut, amountIn);
    if (!quote) {
      throw new Error(`No liquidity found for ${inSymbol}→${outSymbol} on Base ${this.network}.`);
    }

    const minOut = (quote.amountOut * BigInt(10000 - slippageBps)) / 10000n;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + deadlineMinutes * 60);

    // Approve router to spend input token
    const approveTx = await this.walletClient.writeContract({
      address: tokenIn,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [this.addrs.SWAP_ROUTER_02, amountIn],
      account: this.account,
      chain: this.network === 'mainnet' ? base : baseSepolia,
    });
    await this.publicClient.waitForTransactionReceipt({ hash: approveTx });

    // Execute swap
    const swapTx = await this.walletClient.writeContract({
      address: this.addrs.SWAP_ROUTER_02,
      abi: SWAP_ROUTER_02_ABI,
      functionName: 'exactInputSingle',
      args: [
        {
          tokenIn,
          tokenOut,
          fee: quote.fee as FeeTier,
          recipient: this.account.address,
          amountIn,
          amountOutMinimum: minOut,
          sqrtPriceLimitX96: 0n,
        },
      ],
      account: this.account,
      chain: this.network === 'mainnet' ? base : baseSepolia,
    });

    const receipt = await this.publicClient.waitForTransactionReceipt({ hash: swapTx });

    const explorerBase = this.network === 'mainnet'
      ? 'https://basescan.org/tx/'
      : 'https://sepolia.basescan.org/tx/';

    return {
      chain: 'base',
      txHash: swapTx,
      from: this.account.address,
      inputToken,
      inputSymbol: inSymbol,
      outputToken,
      outputSymbol: outSymbol,
      inputAmount,
      outputAmount: formatTokenAmount(quote.amountOut, outDecimals),
      explorerUrl: explorerBase + swapTx,
    };
  }

  // ── Transaction status ──────────────────────────────────────────────────────

  async getTransactionStatus(txHash: string): Promise<TransactionStatus> {
    const explorerBase = this.network === 'mainnet'
      ? 'https://basescan.org/tx/'
      : 'https://sepolia.basescan.org/tx/';

    try {
      const receipt = await this.publicClient.getTransactionReceipt({
        hash: txHash as Hex,
      });

      if (!receipt) {
        return {
          chain: 'base',
          txHash,
          status: 'pending',
          explorerUrl: explorerBase + txHash,
        };
      }

      let timestamp: string | undefined;
      try {
        const block = await this.publicClient.getBlock({ blockNumber: receipt.blockNumber });
        timestamp = new Date(Number(block.timestamp) * 1000).toISOString();
      } catch {
        // block fetch failure is non-fatal
      }

      return {
        chain: 'base',
        txHash,
        status: receipt.status === 'success' ? 'confirmed' : 'failed',
        blockNumber: Number(receipt.blockNumber),
        timestamp,
        gasUsed: receipt.gasUsed.toString(),
        explorerUrl: explorerBase + txHash,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found') || msg.includes('could not be found')) {
        return { chain: 'base', txHash, status: 'not_found', explorerUrl: explorerBase + txHash };
      }
      throw err;
    }
  }
}

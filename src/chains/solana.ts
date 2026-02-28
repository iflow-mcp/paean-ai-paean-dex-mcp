import {
  Connection,
  Keypair,
  PublicKey,
  VersionedTransaction,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { mnemonicToSeedSync } from '@scure/bip39';
import { derivePath } from 'ed25519-hd-key';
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

// ── Constants ─────────────────────────────────────────────────────────────────

const MAINNET_RPC = 'https://api.mainnet-beta.solana.com';
const DEVNET_RPC = 'https://api.devnet.solana.com';

const MAINNET_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const SOL_MINT = 'So11111111111111111111111111111111111111112'; // Wrapped SOL

const JUPITER_QUOTE_API = 'https://quote-api.jup.ag/v6';
const JUPITER_PRICE_API = 'https://price.jup.ag/v6';

// ── Jupiter API types ─────────────────────────────────────────────────────────

interface JupiterQuoteResponse {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: string;
  routePlan: Array<{
    swapInfo: {
      ammKey: string;
      label: string;
      inputMint: string;
      outputMint: string;
      inAmount: string;
      outAmount: string;
      feeAmount: string;
      feeMint: string;
    };
    percent: number;
  }>;
}

interface JupiterSwapResponse {
  swapTransaction: string;
  lastValidBlockHeight: number;
}

interface JupiterPriceResponse {
  data: Record<string, {
    id: string;
    mintSymbol: string;
    vsToken: string;
    vsTokenSymbol: string;
    price: number;
  }>;
}

// ── SPL token account layout (minimal) ───────────────────────────────────────

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJe1bep');

function getAssociatedTokenAddress(mint: PublicKey, owner: PublicKey): PublicKey {
  const [address] = PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  return address;
}

// ── Provider ──────────────────────────────────────────────────────────────────

export class SolanaChainProvider implements ChainProvider {
  readonly chainId = 'solana' as const;
  private connection: Connection;
  private keypair?: Keypair;
  private network: 'mainnet' | 'testnet';
  private usdcMint: string;

  constructor(config: ChainConfig) {
    this.network = config.network;
    this.usdcMint = config.network === 'mainnet' ? MAINNET_USDC_MINT : DEVNET_USDC_MINT;
    const rpcUrl = config.rpcUrl ?? (config.network === 'mainnet' ? MAINNET_RPC : DEVNET_RPC);
    this.connection = new Connection(rpcUrl, 'confirmed');

    if (config.privateKey) {
      const decoded = bs58.decode(config.privateKey);
      this.keypair = Keypair.fromSecretKey(decoded);
    } else if (config.mnemonic) {
      const seed = mnemonicToSeedSync(config.mnemonic);
      const path = config.hdPath ?? "m/44'/501'/0'/0'";
      const derived = derivePath(path, Buffer.from(seed).toString('hex'));
      this.keypair = Keypair.fromSeed(derived.key);
    }
  }

  getWalletAddress(): string | undefined {
    return this.keypair?.publicKey.toBase58();
  }

  // ── Token metadata (via Jupiter token list fallback) ────────────────────────

  private async getTokenMetadata(mint: string): Promise<{ symbol: string; decimals: number }> {
    if (mint === SOL_MINT || mint === 'So11111111111111111111111111111111111111111') {
      return { symbol: 'SOL', decimals: 9 };
    }
    if (mint === this.usdcMint) {
      return { symbol: 'USDC', decimals: 6 };
    }
    // Fetch from Jupiter token list
    try {
      const resp = await fetch(`https://tokens.jup.ag/token/${mint}`);
      if (resp.ok) {
        const data = await resp.json() as { symbol: string; decimals: number };
        return { symbol: data.symbol, decimals: data.decimals };
      }
    } catch {
      // fall through
    }
    // Fall back to on-chain mint info
    try {
      const info = await this.connection.getParsedAccountInfo(new PublicKey(mint));
      const parsed = (info.value?.data as { parsed?: { info?: { decimals?: number } } })?.parsed;
      const decimals = parsed?.info?.decimals ?? 6;
      return { symbol: mint.slice(0, 4) + '...', decimals };
    } catch {
      return { symbol: mint.slice(0, 4) + '...', decimals: 6 };
    }
  }

  // ── Balances ────────────────────────────────────────────────────────────────

  async getTokenBalance(walletAddress: string, tokenAddress: string): Promise<TokenBalance> {
    const owner = new PublicKey(walletAddress);
    const mint = new PublicKey(tokenAddress);
    const { symbol, decimals } = await this.getTokenMetadata(tokenAddress);

    const ata = getAssociatedTokenAddress(mint, owner);
    try {
      const accountInfo = await this.connection.getTokenAccountBalance(ata);
      const rawAmount = accountInfo.value.amount;
      return {
        chain: 'solana',
        walletAddress,
        tokenAddress,
        symbol,
        decimals,
        rawAmount,
        formattedAmount: formatTokenAmount(BigInt(rawAmount), decimals),
      };
    } catch {
      return {
        chain: 'solana',
        walletAddress,
        tokenAddress,
        symbol,
        decimals,
        rawAmount: '0',
        formattedAmount: '0',
      };
    }
  }

  async getNativeBalance(walletAddress: string): Promise<NativeBalance> {
    const lamports = await this.connection.getBalance(new PublicKey(walletAddress));
    return {
      chain: 'solana',
      walletAddress,
      symbol: 'SOL',
      decimals: 9,
      rawAmount: lamports.toString(),
      formattedAmount: formatTokenAmount(BigInt(lamports), 9),
    };
  }

  // ── Pricing ─────────────────────────────────────────────────────────────────

  async getTokenPrice(tokenAddress: string): Promise<TokenPrice> {
    const { symbol } = await this.getTokenMetadata(tokenAddress);

    if (tokenAddress === this.usdcMint) {
      return { chain: 'solana', tokenAddress, symbol: 'USDC', priceUsd: '1.00', source: 'fixed' };
    }

    const url = `${JUPITER_PRICE_API}/price?ids=${tokenAddress}&vsToken=USDC`;
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Jupiter price API error: ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json() as JupiterPriceResponse;
    const entry = data.data[tokenAddress];
    if (!entry) {
      throw new Error(`No price data found for ${symbol} (${tokenAddress}) on Jupiter.`);
    }

    return {
      chain: 'solana',
      tokenAddress,
      symbol: entry.mintSymbol || symbol,
      priceUsd: entry.price.toString(),
      source: 'jupiter-price-v6',
    };
  }

  // ── Quotes ──────────────────────────────────────────────────────────────────

  async getSwapQuote(
    inputToken: string,
    outputToken: string,
    inputAmount: string,
    slippageBps = 50,
  ): Promise<DexQuote> {
    const [inMeta, outMeta] = await Promise.all([
      this.getTokenMetadata(inputToken),
      this.getTokenMetadata(outputToken),
    ]);

    const amountIn = parseTokenAmount(inputAmount, inMeta.decimals);

    const params = new URLSearchParams({
      inputMint: inputToken,
      outputMint: outputToken,
      amount: amountIn.toString(),
      slippageBps: slippageBps.toString(),
      onlyDirectRoutes: 'false',
    });

    const resp = await fetch(`${JUPITER_QUOTE_API}/quote?${params}`);
    if (!resp.ok) {
      const body = await resp.text();
      throw new Error(`Jupiter quote API error ${resp.status}: ${body}`);
    }
    const quote = await resp.json() as JupiterQuoteResponse;

    const route: RouteStep[] = quote.routePlan.map(step => ({
      protocol: step.swapInfo.label,
      poolAddress: step.swapInfo.ammKey,
      inputToken: step.swapInfo.inputMint,
      outputToken: step.swapInfo.outputMint,
    }));

    return {
      chain: 'solana',
      inputToken,
      inputSymbol: inMeta.symbol,
      outputToken,
      outputSymbol: outMeta.symbol,
      inputAmount,
      outputAmount: formatTokenAmount(BigInt(quote.outAmount), outMeta.decimals),
      minOutputAmount: formatTokenAmount(BigInt(quote.otherAmountThreshold), outMeta.decimals),
      priceImpactPct: parseFloat(quote.priceImpactPct).toFixed(4),
      slippageBps: quote.slippageBps,
      route,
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
    if (!this.keypair) {
      throw new Error('No wallet configured. Set DEX_PRIVATE_KEY_SOLANA or DEX_MNEMONIC to execute swaps.');
    }

    const [inMeta, outMeta] = await Promise.all([
      this.getTokenMetadata(inputToken),
      this.getTokenMetadata(outputToken),
    ]);

    const amountIn = parseTokenAmount(inputAmount, inMeta.decimals);

    // Get quote
    const quoteParams = new URLSearchParams({
      inputMint: inputToken,
      outputMint: outputToken,
      amount: amountIn.toString(),
      slippageBps: slippageBps.toString(),
    });
    const quoteResp = await fetch(`${JUPITER_QUOTE_API}/quote?${quoteParams}`);
    if (!quoteResp.ok) {
      const body = await quoteResp.text();
      throw new Error(`Jupiter quote error ${quoteResp.status}: ${body}`);
    }
    const quoteData = await quoteResp.json() as JupiterQuoteResponse;

    // Get swap transaction
    const swapResp = await fetch(`${JUPITER_QUOTE_API}/swap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quoteResponse: quoteData,
        userPublicKey: this.keypair.publicKey.toBase58(),
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: 'auto',
      }),
    });
    if (!swapResp.ok) {
      const body = await swapResp.text();
      throw new Error(`Jupiter swap error ${swapResp.status}: ${body}`);
    }
    const swapData = await swapResp.json() as JupiterSwapResponse;

    // Deserialize, sign, and send
    const txBytes = Buffer.from(swapData.swapTransaction, 'base64');
    const tx = VersionedTransaction.deserialize(txBytes);
    tx.sign([this.keypair]);

    const rawTx = tx.serialize();
    const txHash = await this.connection.sendRawTransaction(rawTx, {
      skipPreflight: false,
      maxRetries: 3,
    });

    // Wait for confirmation
    const { blockhash, lastValidBlockHeight } = await this.connection.getLatestBlockhash();
    await this.connection.confirmTransaction(
      { signature: txHash, blockhash, lastValidBlockHeight: swapData.lastValidBlockHeight },
      'confirmed',
    );

    const explorerBase = this.network === 'mainnet'
      ? 'https://solscan.io/tx/'
      : 'https://solscan.io/tx/?cluster=devnet';

    return {
      chain: 'solana',
      txHash,
      from: this.keypair.publicKey.toBase58(),
      inputToken,
      inputSymbol: inMeta.symbol,
      outputToken,
      outputSymbol: outMeta.symbol,
      inputAmount,
      outputAmount: formatTokenAmount(BigInt(quoteData.outAmount), outMeta.decimals),
      explorerUrl: explorerBase + txHash,
    };
  }

  // ── Transaction status ──────────────────────────────────────────────────────

  async getTransactionStatus(txHash: string): Promise<TransactionStatus> {
    const explorerBase = this.network === 'mainnet'
      ? 'https://solscan.io/tx/'
      : 'https://solscan.io/tx/?cluster=devnet&tx=';

    try {
      const tx = await this.connection.getTransaction(txHash, {
        commitment: 'confirmed',
        maxSupportedTransactionVersion: 0,
      });

      if (!tx) {
        // Check if it's in the mempool
        const statuses = await this.connection.getSignatureStatuses([txHash]);
        const statusInfo = statuses.value[0];
        if (!statusInfo) {
          return { chain: 'solana', txHash, status: 'not_found', explorerUrl: explorerBase + txHash };
        }
        return { chain: 'solana', txHash, status: 'pending', explorerUrl: explorerBase + txHash };
      }

      const failed = tx.meta?.err !== null;
      const timestamp = tx.blockTime
        ? new Date(tx.blockTime * 1000).toISOString()
        : undefined;

      return {
        chain: 'solana',
        txHash,
        status: failed ? 'failed' : 'confirmed',
        blockNumber: tx.slot,
        timestamp,
        gasUsed: tx.meta?.fee?.toString(),
        explorerUrl: explorerBase + txHash,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('not found')) {
        return { chain: 'solana', txHash, status: 'not_found', explorerUrl: explorerBase + txHash };
      }
      throw err;
    }
  }
}

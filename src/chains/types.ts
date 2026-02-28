export type ChainId = 'base' | 'solana';
export type Network = 'mainnet' | 'testnet';

// ── Configuration ─────────────────────────────────────────────────────────────

export interface ChainConfig {
  network: Network;
  rpcUrl?: string;
  /** Hex private key (Base: 0x…, Solana: base58). Takes precedence over mnemonic. */
  privateKey?: string;
  /** BIP-39 mnemonic phrase (12 or 24 words). Used when privateKey is not set. */
  mnemonic?: string;
  /** HD derivation path index. Default: 0 → m/44'/60'/0'/0/0 (Base) or m/44'/501'/0'/0' (Solana). */
  hdPath?: string;
  slippageBps?: number;
}

// ── Token ─────────────────────────────────────────────────────────────────────

export interface TokenInfo {
  chain: ChainId;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logoUri?: string;
}

// ── Balances ──────────────────────────────────────────────────────────────────

export interface TokenBalance {
  chain: ChainId;
  walletAddress: string;
  tokenAddress: string;
  symbol: string;
  decimals: number;
  rawAmount: string;
  formattedAmount: string;
}

export interface NativeBalance {
  chain: ChainId;
  walletAddress: string;
  symbol: string;
  decimals: number;
  rawAmount: string;
  formattedAmount: string;
}

// ── Pricing ───────────────────────────────────────────────────────────────────

export interface TokenPrice {
  chain: ChainId;
  tokenAddress: string;
  symbol: string;
  priceUsd: string;
  source: string;
}

// ── Quotes & Swaps ────────────────────────────────────────────────────────────

export interface RouteStep {
  protocol: string;
  poolAddress?: string;
  inputToken: string;
  outputToken: string;
}

export interface DexQuote {
  chain: ChainId;
  inputToken: string;
  inputSymbol: string;
  outputToken: string;
  outputSymbol: string;
  inputAmount: string;
  outputAmount: string;
  minOutputAmount: string;
  priceImpactPct: string;
  slippageBps: number;
  route: RouteStep[];
  feeBps?: number;
  feeAmount?: string;
  validUntil?: number;
}

export interface SwapResult {
  chain: ChainId;
  txHash: string;
  from: string;
  inputToken: string;
  inputSymbol: string;
  outputToken: string;
  outputSymbol: string;
  inputAmount: string;
  outputAmount: string;
  explorerUrl: string;
}

// ── Transaction ───────────────────────────────────────────────────────────────

export interface TransactionStatus {
  chain: ChainId;
  txHash: string;
  status: 'confirmed' | 'pending' | 'failed' | 'not_found';
  blockNumber?: number;
  timestamp?: string;
  gasUsed?: string;
  explorerUrl: string;
}

// ── ChainProvider interface ───────────────────────────────────────────────────

export interface ChainProvider {
  readonly chainId: ChainId;

  getWalletAddress(): string | undefined;

  getTokenBalance(walletAddress: string, tokenAddress: string): Promise<TokenBalance>;

  getNativeBalance(walletAddress: string): Promise<NativeBalance>;

  getTokenPrice(tokenAddress: string): Promise<TokenPrice>;

  getSwapQuote(
    inputToken: string,
    outputToken: string,
    inputAmount: string,
    slippageBps?: number,
  ): Promise<DexQuote>;

  executeSwap(
    inputToken: string,
    outputToken: string,
    inputAmount: string,
    slippageBps?: number,
    deadlineMinutes?: number,
  ): Promise<SwapResult>;

  getTransactionStatus(txHash: string): Promise<TransactionStatus>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

export function formatTokenAmount(raw: bigint, decimals: number): string {
  const divisor = BigInt(10 ** decimals);
  const whole = raw / divisor;
  const fraction = raw % divisor;
  if (fraction === 0n) return whole.toString();
  const fractionStr = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole}.${fractionStr}`;
}

export function parseTokenAmount(amount: string, decimals: number): bigint {
  const [whole, frac = ''] = amount.split('.');
  const fracPadded = frac.padEnd(decimals, '0').slice(0, decimals);
  return BigInt(whole) * BigInt(10 ** decimals) + BigInt(fracPadded || '0');
}

'use client';

import {
  searchPools,
  getPoolDetails,
  calculateShareValue,
  watchPool,
  unwatchPool,
  getWatchedPools,
  type PoolDetails,
  type ShareValueResult,
  type WatchedPoolItem,
  type NetworkChoice,
} from '@/lib/api';
import { Loader2, RefreshCw, Search, Star, Trash2, Calculator, TrendingUp } from 'lucide-react';
import { useState, useEffect, useCallback, useRef } from 'react';
import { ErrorState } from './state-display';

const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

interface AssetInput {
  type: 'native' | 'custom';
  code: string;
  issuer: string;
}

const ASSET_PATTERN = /^(?:XLM|[A-Za-z0-9]{1,12}:G[A-Z2-7]{55})$/;

function assetToParam(asset: AssetInput): string {
  if (asset.type === 'native') return 'XLM';
  return `${asset.code}:${asset.issuer}`;
}

function parseAssetDraft(value: string): AssetInput | null {
  const trimmed = value.trim();
  if (!ASSET_PATTERN.test(trimmed)) return null;
  if (trimmed === 'XLM') {
    return { type: 'native', code: 'XLM', issuer: '' };
  }
  const [code, issuer] = trimmed.split(':');
  return { type: 'custom', code, issuer };
}

function shortKey(key: string): string {
  if (!key) return '—';
  return key.length > 12 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key;
}

export function LiquidityPoolsTool() {
  const [network, setNetwork] = useState<NetworkChoice>('testnet');
  const [assetA, setAssetA] = useState<AssetInput>({ type: 'native', code: 'XLM', issuer: '' });
  const [assetB, setAssetB] = useState<AssetInput>({
    type: 'custom',
    code: 'USDC',
    issuer: TESTNET_USDC_ISSUER,
  });
  const [assetADraft, setAssetADraft] = useState('XLM');
  const [assetBDraft, setAssetBDraft] = useState(`USDC:${TESTNET_USDC_ISSUER}`);

  const [searchResults, setSearchResults] = useState<PoolDetails[]>([]);
  const [selectedPool, setSelectedPool] = useState<PoolDetails | null>(null);
  const [shareAmount, setShareAmount] = useState('');
  const [shareValue, setShareValue] = useState<ShareValueResult | null>(null);

  const [watchedPools, setWatchedPools] = useState<WatchedPoolItem[]>([]);
  const [watchedPoolsError, setWatchedPoolsError] = useState<string | null>(null);
  const [pendingWatchKeys, setPendingWatchKeys] = useState<Set<string>>(() => new Set());
  const [pendingUnwatchIds, setPendingUnwatchIds] = useState<Set<string>>(() => new Set());
  const pendingWatchKeysRef = useRef<Set<string>>(new Set());
  const pendingUnwatchIdsRef = useRef<Set<string>>(new Set());
  const calcRequestRef = useRef(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchWatched = useCallback(async () => {
    setWatchedPoolsError(null);
    try {
      const pools = await getWatchedPools();
      setWatchedPools(pools);
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status !== 401 && status !== 403) {
        setWatchedPoolsError(err instanceof Error ? err.message : 'Failed to load watched pools');
      }
    }
  }, []);

  // Fetch watched pools on mount
  useEffect(() => {
    void fetchWatched();
  }, [fetchWatched]);

  const handleSearch = useCallback(async () => {
    const parsedAssetA = parseAssetDraft(assetADraft);
    const parsedAssetB = parseAssetDraft(assetBDraft);
    if (!parsedAssetA || !parsedAssetB) {
      setError('Use "XLM" or "CODE:ISSUER" for both assets');
      return;
    }

    setLoading(true);
    setError(null);
    setSelectedPool(null);
    setShareValue(null);
    setAssetA(parsedAssetA);
    setAssetB(parsedAssetB);

    try {
      const results = await searchPools(
        assetToParam(parsedAssetA),
        assetToParam(parsedAssetB),
        network,
      );
      setSearchResults(results);
      if (results.length === 0) {
        setError('No pools found for this asset pair');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  }, [assetADraft, assetBDraft, network]);

  const handleSelectPool = async (pool: PoolDetails) => {
    calcRequestRef.current += 1;
    setSelectedPool(pool);
    setShareValue(null);
  };

  const handleCalculateValue = async () => {
    if (!selectedPool || !shareAmount) return;
    const requestId = ++calcRequestRef.current;
    const targetPoolId = selectedPool.poolId;

    setLoading(true);
    setError(null);

    try {
      const result = await calculateShareValue({
        poolId: targetPoolId,
        shares: shareAmount,
        network,
      });
      if (calcRequestRef.current === requestId) {
        setShareValue(result);
      }
    } catch (err) {
      if (calcRequestRef.current === requestId) {
        setError(err instanceof Error ? err.message : 'Calculation failed');
      }
    } finally {
      if (calcRequestRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  const handleWatchPool = async () => {
    if (!selectedPool) return;
    const targetPool = selectedPool;
    const targetNetwork = network;
    const watchKey = `${targetPool.poolId}:${targetNetwork}`;
    if (pendingWatchKeysRef.current.has(watchKey)) return;

    pendingWatchKeysRef.current.add(watchKey);
    setPendingWatchKeys((prev) => {
      const next = new Set(prev);
      next.add(watchKey);
      return next;
    });

    try {
      const watched = await watchPool({
        poolId: targetPool.poolId,
        assetA: targetPool.assetA,
        assetB: targetPool.assetB,
        network: targetNetwork,
      });
      setWatchedPools((prev) =>
        prev.some((p) => p.id === watched.id) ? prev : [watched, ...prev],
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to watch pool');
    } finally {
      pendingWatchKeysRef.current.delete(watchKey);
      setPendingWatchKeys((prev) => {
        const next = new Set(prev);
        next.delete(watchKey);
        return next;
      });
    }
  };

  const handleUnwatchPool = async (id: string) => {
    if (pendingUnwatchIdsRef.current.has(id)) return;

    pendingUnwatchIdsRef.current.add(id);
    setPendingUnwatchIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    try {
      await unwatchPool(id);
      setWatchedPools((prev) => prev.filter((p: WatchedPoolItem) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unwatch pool');
    } finally {
      pendingUnwatchIdsRef.current.delete(id);
      setPendingUnwatchIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleLoadWatched = async (watched: WatchedPoolItem) => {
    setLoading(true);
    setError(null);

    try {
      const pool = await getPoolDetails(watched.poolId, watched.network as NetworkChoice);
      setSelectedPool(pool);
      setSearchResults([pool]);
      setNetwork(watched.network as NetworkChoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pool');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Network Selector */}
      <div className="flex items-center gap-4">
        <label className="text-sm font-medium">Network:</label>
        <div className="flex gap-2">
          {(['testnet', 'mainnet'] as NetworkChoice[]).map((n) => (
            <button
              key={n}
              onClick={() => setNetwork(n)}
              className={`px-4 py-2 text-sm font-medium rounded-md border transition-colors ${
                network === n
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background border-border hover:bg-muted'
              }`}
            >
              {n.charAt(0).toUpperCase() + n.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Asset Input */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <label className="text-sm font-medium">Asset A</label>
          <div className="flex gap-2">
            <button
              onClick={() => {
                setAssetA({ type: 'native', code: 'XLM', issuer: '' });
                setAssetADraft('XLM');
              }}
              className={`px-3 py-2 text-sm font-mono rounded-md border transition-colors ${
                assetA.type === 'native'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background border-border hover:bg-muted'
              }`}
            >
              XLM (Native)
            </button>
            <input
              type="text"
              placeholder="CODE:ISSUER"
              value={assetADraft}
              onChange={(e) => setAssetADraft(e.target.value)}
              className="flex-1 px-3 py-2 text-sm font-mono rounded-md border border-border bg-background"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium">Asset B</label>
          <div className="flex gap-2">
            <button
              onClick={() => {
                setAssetB({ type: 'native', code: 'XLM', issuer: '' });
                setAssetBDraft('XLM');
              }}
              className={`px-3 py-2 text-sm font-mono rounded-md border transition-colors ${
                assetB.type === 'native'
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background border-border hover:bg-muted'
              }`}
            >
              XLM (Native)
            </button>
            <input
              type="text"
              placeholder="CODE:ISSUER"
              value={assetBDraft}
              onChange={(e) => setAssetBDraft(e.target.value)}
              className="flex-1 px-3 py-2 text-sm font-mono rounded-md border border-border bg-background"
            />
          </div>
        </div>
      </div>

      <button
        onClick={handleSearch}
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors disabled:opacity-50"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        Search Pools
      </button>

      {error && <ErrorState message={error} onRetry={() => setError(null)} />}

      {watchedPoolsError && (
        <ErrorState
          message={watchedPoolsError}
          onRetry={() => void fetchWatched()}
          retryLabel="Retry watched pools"
        />
      )}

      {/* Watched Pools */}
      {watchedPools.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium flex items-center gap-2">
            <Star className="h-4 w-4" />
            Watched Pools
          </h3>
          <div className="space-y-2">
            {watchedPools.map((watched) => (
              <div
                key={watched.id}
                className="flex items-center justify-between p-3 rounded-md border border-border bg-background"
              >
                <div className="flex-1">
                  <div className="text-sm font-medium">
                    {watched.label || `${watched.assetA}/${watched.assetB}`}
                  </div>
                  <div className="text-xs text-muted-foreground">{shortKey(watched.poolId)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleLoadWatched(watched)}
                    className="p-2 rounded-md hover:bg-muted transition-colors"
                    title="Load pool"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => handleUnwatchPool(watched.id)}
                    disabled={pendingUnwatchIds.has(watched.id)}
                    className="p-2 rounded-md hover:bg-muted transition-colors text-destructive disabled:opacity-50"
                    title="Remove from watchlist"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search Results */}
      {searchResults.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium">Found Pools</h3>
          <div className="space-y-2">
            {searchResults.map((pool) => (
              <div
                key={pool.poolId}
                onClick={() => handleSelectPool(pool)}
                className={`p-4 rounded-md border cursor-pointer transition-colors ${
                  selectedPool?.poolId === pool.poolId
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:bg-muted'
                }`}
              >
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <div className="font-medium">
                      {pool.assetA} / {pool.assetB}
                    </div>
                    <div className="text-xs text-muted-foreground font-mono">
                      {shortKey(pool.poolId)}
                    </div>
                  </div>
                  <div className="text-right text-sm">
                    <div className="font-medium">{pool.feePct}</div>
                    <div className="text-xs text-muted-foreground">
                      {pool.totalTrustlines} trustlines
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-muted-foreground">Reserve A</div>
                    <div className="font-mono">{pool.reserveA}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Reserve B</div>
                    <div className="font-mono">{pool.reserveB}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selected Pool Details & Share Calculator */}
      {selectedPool && (
        <div className="space-y-4 p-4 rounded-md border border-border bg-background">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium flex items-center gap-2">
              <Calculator className="h-4 w-4" />
              Share Value Calculator
            </h3>
            <button
              onClick={handleWatchPool}
              disabled={pendingWatchKeys.has(`${selectedPool.poolId}:${network}`)}
              className="p-2 rounded-md hover:bg-muted transition-colors disabled:opacity-50"
              title="Add to watchlist"
            >
              <Star className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-muted-foreground">Total Shares</div>
              <div className="font-mono">{selectedPool.totalShares}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Spot Price (A/B)</div>
              <div className="font-mono">
                {selectedPool.spotPriceAperB ?? 'Unavailable (empty pool)'}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Your LP Shares</label>
            <input
              type="text"
              placeholder="e.g. 100.0000000"
              value={shareAmount}
              onChange={(e) => {
                calcRequestRef.current += 1;
                setShareAmount(e.target.value);
                setShareValue(null);
              }}
              className="w-full px-3 py-2 text-sm font-mono rounded-md border border-border bg-background"
            />
          </div>

          <button
            onClick={handleCalculateValue}
            disabled={loading || !shareAmount}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <TrendingUp className="h-4 w-4" />
            )}
            Calculate Value
          </button>

          {shareValue && (
            <div className="space-y-3 p-4 rounded-md bg-muted">
              <h4 className="text-sm font-medium">Share Value</h4>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <div className="text-muted-foreground">{shareValue.assetA} Value</div>
                  <div className="font-mono font-medium">{shareValue.valueA}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">{shareValue.assetB} Value</div>
                  <div className="font-mono font-medium">{shareValue.valueB}</div>
                </div>
              </div>
              <div className="text-sm">
                <div className="text-muted-foreground">Pool Ownership</div>
                <div className="font-mono font-medium">{shareValue.sharePercentage}%</div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

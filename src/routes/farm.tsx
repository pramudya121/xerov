import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useAccount, useReadContract, useSwitchChain } from "wagmi";
import { base } from "@/lib/chain";
import { WalletModal } from "@/components/wallet/ConnectButton";
import { useToast } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  Clock3,
  Coins,
  ExternalLink,
  Gem,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";

const NFT_CONTRACT = "0xAd348989FBe2A3d0daAAbca904261b9408FB9D01" as const;
const NFT_TOKEN_ID = 0n;
const BASE_REWARD = 1.25;
const MULTIPLIER = 1.25;
const DAILY_REWARD = BASE_REWARD * MULTIPLIER;
const COOLDOWN = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = "orvex.farmPoint.preview";

const erc1155Abi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "id", type: "uint256" },
    ],
    outputs: [{ name: "balance", type: "uint256" }],
  },
] as const;

type FarmPointRecord = {
  totalPoints: number;
  lastClaimAt: number | null;
  lastClaimAmount: number | null;
};

const emptyRecord: FarmPointRecord = {
  totalPoints: 0,
  lastClaimAt: null,
  lastClaimAmount: null,
};

function readRecord(address?: string): FarmPointRecord {
  if (!address || typeof window === "undefined") return emptyRecord;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}.${address.toLowerCase()}`);
    if (!raw) return emptyRecord;
    const value = JSON.parse(raw) as Partial<FarmPointRecord>;
    return {
      totalPoints:
        typeof value.totalPoints === "number" && Number.isFinite(value.totalPoints)
          ? value.totalPoints
          : 0,
      lastClaimAt: typeof value.lastClaimAt === "number" ? value.lastClaimAt : null,
      lastClaimAmount: typeof value.lastClaimAmount === "number" ? value.lastClaimAmount : null,
    };
  } catch {
    return emptyRecord;
  }
}

function formatCountdown(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return [hours, minutes, remainder].map((part) => String(part).padStart(2, "0")).join(":");
}

export const Route = createFileRoute("/farm")({
  component: FarmPointPage,
  head: () => ({
    meta: [
      { title: "Farm Point — ORVEX" },
      {
        name: "description",
        content: "Claim daily ORVEX Farm Points with your Passport NFT on Base.",
      },
    ],
  }),
});

function FarmPointPage() {
  const { address, isConnected } = useAccount();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const toast = useToast();
  const [walletOpen, setWalletOpen] = useState(false);
  const [record, setRecord] = useState<FarmPointRecord>(emptyRecord);
  const [now, setNow] = useState(() => Date.now());
  const [claiming, setClaiming] = useState(false);

  const ownership = useReadContract({
    address: NFT_CONTRACT,
    abi: erc1155Abi,
    functionName: "balanceOf",
    args: address ? [address, NFT_TOKEN_ID] : undefined,
    chainId: base.id,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });

  useEffect(() => {
    setRecord(readRecord(address));
  }, [address]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const isHolder = ownership.data !== undefined && ownership.data > 0n;
  const nextClaimAt = record.lastClaimAt === null ? null : record.lastClaimAt + COOLDOWN;
  const remaining = nextClaimAt === null ? 0 : Math.max(0, nextClaimAt - now);
  const canClaim = isConnected && isHolder && !ownership.isError && remaining === 0 && !claiming;

  const claimDailyPoint = () => {
    if (!canClaim || !address) return;
    setClaiming(true);
    try {
      const nextRecord: FarmPointRecord = {
        totalPoints: Number((record.totalPoints + DAILY_REWARD).toFixed(4)),
        lastClaimAt: Date.now(),
        lastClaimAmount: DAILY_REWARD,
      };
      localStorage.setItem(
        `${STORAGE_PREFIX}.${address.toLowerCase()}`,
        JSON.stringify(nextRecord),
      );
      setRecord(nextRecord);
      toast.push({
        title: "Preview claim successful",
        description: `${DAILY_REWARD.toFixed(4)} Point ORVEX added on this device. Connect a backend to issue real points.`,
        type: "success",
      });
    } catch {
      toast.push({
        title: "Claim preview could not be saved",
        description:
          "Browser storage is unavailable. Please check your browser settings and try again.",
        type: "error",
      });
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="relative isolate min-h-[calc(100vh-8rem)] overflow-hidden px-4 py-10 sm:px-6 sm:py-14">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute -left-40 top-12 h-96 w-96 rounded-full bg-blue-600/15 blur-[120px]" />
        <div className="absolute -right-36 top-48 h-96 w-96 rounded-full bg-violet-600/20 blur-[130px]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(112,146,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(112,146,255,0.035)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:linear-gradient(to_bottom,black,transparent_80%)]" />
      </div>

      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-300/15 bg-blue-400/[0.06] px-3 py-1.5 text-xs font-medium text-blue-100/80">
            <span className="h-2 w-2 rounded-full bg-blue-400 shadow-[0_0_12px_#60a5fa]" />
            Base Network
          </div>
          {isConnected ? (
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-white/70">
              <Wallet className="h-3.5 w-3.5 text-blue-300" />
              {address?.slice(0, 6)}…{address?.slice(-4)}
            </div>
          ) : (
            <Button
              onClick={() => setWalletOpen(true)}
              className="rounded-full bg-white text-slate-950 hover:bg-blue-100"
            >
              <Wallet className="mr-2 h-4 w-4" />
              Connect wallet
            </Button>
          )}
        </header>

        <section className="mb-10 text-center">
          <div className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.25em] text-blue-200/70">
            <Sparkles className="h-4 w-4" />
            Your daily onchain ritual
          </div>
          <h1 className="text-4xl font-semibold tracking-[-0.04em] text-white sm:text-6xl">
            Farm{" "}
            <span className="bg-gradient-to-r from-blue-300 via-indigo-300 to-violet-300 bg-clip-text text-transparent">
              Point
            </span>
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-sm leading-6 text-white/55 sm:text-base">
            Hold an ORVEX Passport to unlock your daily Point ORVEX reward on Base.
          </p>
        </section>

        <div className="mx-auto grid max-w-5xl items-start gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="relative overflow-hidden rounded-[2rem] border border-blue-300/15 bg-[#0d1020]/90 p-5 shadow-[0_24px_90px_-40px_rgba(76,105,255,.55)] backdrop-blur-xl sm:p-8">
            <div
              aria-hidden
              className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-violet-500/15 blur-[90px]"
            />
            <div className="relative">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-white/45">
                    Daily reward
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">
                      {DAILY_REWARD.toFixed(4)}
                    </span>
                    <span className="text-sm font-medium text-blue-200/75">Point ORVEX</span>
                  </div>
                  <div className="mt-2 text-xs text-white/40">
                    {BASE_REWARD.toFixed(2)} base points <span className="text-white/25">×</span>{" "}
                    {MULTIPLIER.toFixed(2)}x holder multiplier
                  </div>
                </div>
                <div className="grid h-14 w-14 place-items-center rounded-2xl border border-blue-300/20 bg-blue-400/[0.08] text-blue-200 shadow-[0_0_32px_-12px_rgba(96,165,250,.7)]">
                  <Coins className="h-7 w-7" />
                </div>
              </div>

              <div className="my-7 h-px bg-white/[0.08]" />

              {!isConnected ? (
                <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 text-center sm:p-7">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.06] text-white/60">
                    <Wallet className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-white">Connect your wallet</h2>
                  <p className="mt-2 text-sm text-white/50">
                    Connect to check your ORVEX Passport and unlock Farm Point.
                  </p>
                  <Button
                    onClick={() => setWalletOpen(true)}
                    className="mt-5 h-11 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-white hover:brightness-110 sm:w-auto sm:px-8"
                  >
                    Connect wallet <ArrowRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
              ) : ownership.isLoading ? (
                <div
                  role="status"
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-6 text-center"
                >
                  <LoaderCircle className="mx-auto h-6 w-6 animate-spin text-blue-300" />
                  <p className="mt-3 text-sm text-white/65">Checking Passport ownership on Base…</p>
                </div>
              ) : ownership.isError ? (
                <div className="rounded-2xl border border-rose-300/15 bg-rose-400/[0.04] p-5 text-center">
                  <p className="font-semibold text-white">Could not verify NFT ownership</p>
                  <p className="mt-2 text-sm text-white/50">
                    Base network could not be reached. Your claim stays locked until ownership is
                    verified.
                  </p>
                  <Button
                    variant="outline"
                    onClick={() => ownership.refetch()}
                    className="mt-4 rounded-xl border-white/10 bg-white/[0.04] text-white hover:bg-white/10"
                  >
                    <RefreshCw className="mr-2 h-4 w-4" /> Try again
                  </Button>
                </div>
              ) : !isHolder ? (
                <div className="rounded-2xl border border-amber-200/15 bg-amber-300/[0.035] p-5 text-center sm:p-7">
                  <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-amber-200/15 bg-amber-100/[0.06] text-amber-100/80">
                    <LockKeyhole className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-lg font-semibold text-white">NFT Required</h2>
                  <p className="mt-2 text-sm text-white/55">
                    You need to hold the NFT to access Farm Point
                  </p>
                  <Button
                    disabled
                    className="mt-5 h-11 w-full rounded-xl bg-white/[0.08] text-white/40 sm:w-auto sm:px-8"
                  >
                    <LockKeyhole className="mr-2 h-4 w-4" /> Claim locked
                  </Button>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-300/15 bg-emerald-300/[0.035] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/[0.08] px-3 py-1.5 text-xs font-semibold text-emerald-200">
                      <ShieldCheck className="h-4 w-4" /> NFT Holder
                    </div>
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-300/15 bg-blue-300/[0.06] px-3 py-1.5 text-xs font-semibold text-blue-200">
                      <Gem className="h-3.5 w-3.5" /> {MULTIPLIER.toFixed(2)}x multiplier
                    </div>
                  </div>
                  <Button
                    onClick={claimDailyPoint}
                    disabled={!canClaim}
                    className="mt-5 h-12 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-sm font-semibold text-white shadow-[0_8px_28px_-12px_rgba(94,106,255,.9)] transition hover:scale-[1.01] hover:brightness-110 disabled:scale-100 disabled:opacity-45"
                  >
                    {claiming ? (
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    ) : remaining > 0 ? (
                      <Clock3 className="mr-2 h-4 w-4" />
                    ) : (
                      <Sparkles className="mr-2 h-4 w-4" />
                    )}
                    {remaining > 0
                      ? "Claim available in " + formatCountdown(remaining)
                      : claiming
                        ? "Saving preview claim…"
                        : "Claim Daily Point"}
                  </Button>
                  <div className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-white/35">
                    <Clock3 className="h-3.5 w-3.5" />
                    {remaining > 0
                      ? `Next claim in ${formatCountdown(remaining)}`
                      : "One claim every 24 hours"}
                  </div>
                </div>
              )}
            </div>
          </section>

          <aside className="space-y-4">
            <section className="rounded-[1.75rem] border border-white/10 bg-[#0d1020]/80 p-5 backdrop-blur-xl sm:p-6">
              <div className="flex items-center gap-2 text-sm font-medium text-white/70">
                <Coins className="h-4 w-4 text-blue-300" /> Your Point ORVEX
              </div>
              <div className="mt-4 text-3xl font-semibold tracking-tight text-white">
                {record.totalPoints.toFixed(4)}
              </div>
              <div className="mt-1 text-xs text-white/40">Total points on this device</div>
              <div className="mt-5 h-px bg-white/[0.08]" />
              <div className="mt-4 flex items-center justify-between gap-3 text-xs">
                <span className="text-white/45">Last preview claim</span>
                <span className="text-right text-white/70">
                  {record.lastClaimAt
                    ? new Date(record.lastClaimAt).toLocaleString()
                    : "No claims yet"}
                </span>
              </div>
              {record.lastClaimAmount !== null && (
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="text-white/45">Last reward</span>
                  <span className="font-mono text-emerald-200">
                    +{record.lastClaimAmount.toFixed(4)}
                  </span>
                </div>
              )}
            </section>

            <section className="rounded-[1.75rem] border border-white/10 bg-[#0d1020]/80 p-5 backdrop-blur-xl sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-medium text-white/70">
                  <Gem className="h-4 w-4 text-violet-300" /> Passport check
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${!isConnected ? "bg-white/[0.06] text-white/45" : ownership.isLoading ? "bg-blue-300/10 text-blue-200" : ownership.isError ? "bg-rose-300/10 text-rose-200" : isHolder ? "bg-emerald-300/10 text-emerald-200" : "bg-amber-300/10 text-amber-100"}`}
                >
                  {!isConnected
                    ? "Not connected"
                    : ownership.isLoading
                      ? "Checking"
                      : ownership.isError
                        ? "Unavailable"
                        : isHolder
                          ? "Holder verified"
                          : "NFT Required"}
                </span>
              </div>
              <p className="mt-3 break-all font-mono text-[11px] text-white/40">{NFT_CONTRACT}</p>
              <p className="mt-2 text-xs text-white/40">ORVEX Passport · Base · Token ID 0</p>
              <a
                href={`${base.blockExplorers.default.url}/token/${NFT_CONTRACT}?a=${NFT_TOKEN_ID}`}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-1.5 text-xs text-blue-200/75 transition hover:text-white"
              >
                View collection <ExternalLink className="h-3 w-3" />
              </a>
            </section>
          </aside>
        </div>

        <p className="mx-auto mt-6 max-w-5xl rounded-xl border border-amber-200/10 bg-amber-200/[0.025] px-4 py-3 text-center text-[11px] leading-5 text-amber-100/55">
          Preview mode: points and the 24-hour cooldown are stored in this browser only. Connect a
          backend claim API and persistent point ledger before issuing real rewards.
        </p>
      </div>

      <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

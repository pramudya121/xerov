import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useAccount, useReadContract, useSignMessage } from "wagmi";
import { supabase } from "@/integrations/supabase/client";
import { claimDailyPoint as claimDailyPointServer } from "@/lib/point.functions";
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

type PointRecord = {
  totalPoints: number;
  lastClaimAt: number | null;
  lastClaimAmount: number | null;
};

const emptyRecord: PointRecord = { totalPoints: 0, lastClaimAt: null, lastClaimAmount: null };

function formatCountdown(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export const Route = createFileRoute("/point")({
  component: PointPage,
  head: () => ({
    meta: [
      { title: "Point — ORVEX" },
      {
        name: "description",
        content: "Claim daily ORVEX Point rewards with your Passport NFT on Base.",
      },
    ],
  }),
});

function PointPage() {
  const { address } = useAccount();
  return <PointContent key={address?.toLowerCase() ?? "disconnected"} />;
}

function PointContent() {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const toast = useToast();
  const [walletOpen, setWalletOpen] = useState(false);
  const [record, setRecord] = useState<PointRecord>(emptyRecord);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [claiming, setClaiming] = useState(false);
  const [justClaimed, setJustClaimed] = useState(false);
  const [balanceRefresh, setBalanceRefresh] = useState(0);

  const ownership = useReadContract({
    address: NFT_CONTRACT,
    abi: erc1155Abi,
    functionName: "balanceOf",
    args: address ? [address, NFT_TOKEN_ID] : undefined,
    chainId: base.id,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });

  useEffect(() => {
    if (!address) {
      setRecord(emptyRecord);
      setBalanceLoading(false);
      setBalanceError(false);
      return;
    }

    let active = true;
    let revision = 0;
    const wallet = address.toLowerCase();
    setRecord(emptyRecord);
    setBalanceLoading(true);
    setBalanceError(false);

    const loadBalance = async () => {
      const requestRevision = ++revision;
      const { data, error } = await supabase
        .from("nft_point_balances")
        .select("total_points, last_claim_at")
        .eq("wallet_address", wallet)
        .maybeSingle();
      if (!active || requestRevision !== revision) return;
      if (error) {
        setBalanceError(true);
      } else {
        setBalanceError(false);
        const lastClaimAt = data?.last_claim_at ? Date.parse(data.last_claim_at) : null;
        setRecord((current) =>
          (current.lastClaimAt ?? 0) > (lastClaimAt ?? 0)
            ? current
            : {
                totalPoints: Number(data?.total_points ?? 0),
                lastClaimAt,
                lastClaimAmount: current.lastClaimAt === lastClaimAt ? current.lastClaimAmount : null,
              },
        );
      }
      setBalanceLoading(false);
    };

    void loadBalance();
    const channel = supabase
      .channel(`point-balance:${wallet}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "nft_point_balances",
          filter: `wallet_address=eq.${wallet}`,
        },
        (payload) => {
          if (!active || payload.eventType === "DELETE") return;
          revision++;
          const row = payload.new as { total_points: number; last_claim_at: string | null };
          const lastClaimAt = row.last_claim_at ? Date.parse(row.last_claim_at) : null;
          setRecord((current) =>
            (current.lastClaimAt ?? 0) > (lastClaimAt ?? 0)
              ? current
              : {
                  totalPoints: Number(row.total_points),
                  lastClaimAt,
                  lastClaimAmount: current.lastClaimAt === lastClaimAt ? current.lastClaimAmount : null,
                },
          );
          setBalanceError(false);
          setBalanceLoading(false);
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void loadBalance();
      });
    const interval = window.setInterval(() => void loadBalance(), 30_000);
    const refreshOnFocus = () => void loadBalance();
    window.addEventListener("focus", refreshOnFocus);

    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshOnFocus);
      void supabase.removeChannel(channel);
    };
  }, [address, balanceRefresh]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  const isHolder = ownership.data !== undefined && ownership.data > 0n;
  const nextClaimAt = record.lastClaimAt === null ? null : record.lastClaimAt + COOLDOWN;
  const remaining = nextClaimAt === null ? 0 : Math.max(0, nextClaimAt - now);
  const pendingPoints =
    record.lastClaimAt === null
      ? DAILY_REWARD
      : DAILY_REWARD * Math.min(1, Math.max(0, now - record.lastClaimAt) / COOLDOWN);
  const canShowPending =
    isConnected && isHolder && !ownership.isError && !balanceLoading && !balanceError;
  const canClaim =
    isConnected &&
    isHolder &&
    !ownership.isError &&
    !balanceLoading &&
    !balanceError &&
    remaining === 0 &&
    !claiming;

  const claimDailyPoint = async () => {
    if (!canClaim || !address) return;
    setClaiming(true);
    setJustClaimed(false);
    try {
      const proofMessage = [
        "ORVEX Point daily claim",
        `Wallet: ${address.toLowerCase()}`,
        `Issued At: ${Date.now()}`,
        `Nonce: ${crypto.randomUUID()}`,
      ].join("\n");
      const proofSignature = await signMessageAsync({ message: proofMessage });
      const result = await claimDailyPointServer({
        data: { wallet: address, proofMessage, proofSignature },
      });
      if (!result.ok) throw new Error(result.error);
      setRecord({
        totalPoints: result.balance.totalPoints,
        lastClaimAt: Date.parse(result.balance.lastClaimAt),
        lastClaimAmount: result.balance.lastClaimAmount,
      });
      setNow(Date.now());
      setJustClaimed(true);
      toast.push({
        title: "Point claimed",
        description: `${result.balance.lastClaimAmount.toFixed(4)} Point ORVEX added to your balance.`,
        type: "success",
      });
    } catch (error) {
      setBalanceRefresh((value) => value + 1);
      toast.push({
        title: "Point claim failed",
        description: error instanceof Error ? error.message : "Please try again.",
        type: "error",
      });
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="relative isolate min-h-[calc(100vh-8rem)] overflow-hidden px-4 py-10 sm:px-6 sm:py-14">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="animate-aurora absolute -left-40 top-12 h-96 w-96 rounded-full bg-blue-600/15 blur-[120px]" />
        <div className="animate-aurora-2 absolute -right-36 top-48 h-96 w-96 rounded-full bg-violet-600/20 blur-[130px]" />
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
              <Wallet className="mr-2 h-4 w-4" /> Connect wallet
            </Button>
          )}
        </header>

        <section className="relative mb-7 overflow-hidden rounded-[2rem] border border-white/[0.09] bg-[#0b1020]/80 px-6 py-8 shadow-[0_30px_100px_-60px_rgba(99,102,241,.55)] backdrop-blur-xl sm:px-10 sm:py-11">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_15%_0%,rgba(59,130,246,.14),transparent_55%),radial-gradient(ellipse_at_85%_100%,rgba(139,92,246,.13),transparent_48%)]"
          />
          <div className="relative grid items-center gap-7 md:grid-cols-[1fr_auto]">
            <div>
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-blue-300/15 bg-blue-300/[0.06] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-blue-100/75">
                <Sparkles className="h-3.5 w-3.5" /> ORVEX rewards protocol
              </div>
              <h1 className="text-4xl font-semibold leading-[0.98] tracking-[-0.055em] text-white sm:text-6xl">
                Earn your{" "}
                <span className="bg-gradient-to-r from-blue-300 via-indigo-300 to-violet-300 bg-clip-text text-transparent">
                  place.
                </span>
                <br />
                <span className="mt-1 inline-block text-white/90">Collect Point.</span>
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-6 text-white/50 sm:text-base">
                A daily reward for the people building the ORVEX universe. Hold your Passport, claim
                your points, and keep moving forward.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-medium text-white/45">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/75" /> Passport gated
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock3 className="h-3.5 w-3.5 text-blue-300/75" /> Daily rewards
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Gem className="h-3.5 w-3.5 text-violet-300/75" /> Built on Base
                </span>
              </div>
            </div>
            <div
              aria-hidden
              className="relative mx-auto hidden h-48 w-48 place-items-center sm:grid lg:mr-8"
            >
              <div className="absolute inset-1 rounded-full border border-blue-200/10" />
              <div className="animate-spin-slow absolute inset-4 rounded-full border border-dashed border-violet-200/25" />
              <div className="absolute inset-9 rounded-full border border-blue-200/15 bg-blue-300/[0.025]" />
              <div className="relative grid h-24 w-24 place-items-center rounded-[1.8rem] border border-blue-200/20 bg-gradient-to-br from-blue-400/20 via-indigo-400/10 to-violet-400/20 text-blue-100 shadow-[0_0_55px_-15px_rgba(96,165,250,.6)]">
                <Gem className="h-10 w-10 drop-shadow-[0_0_12px_rgba(147,197,253,.75)]" />
              </div>
              <span className="absolute right-5 top-5 h-2 w-2 rounded-full bg-blue-200 shadow-[0_0_12px_#93c5fd]" />
              <span className="absolute bottom-7 left-4 h-1.5 w-1.5 rounded-full bg-violet-200 shadow-[0_0_10px_#c4b5fd]" />
            </div>
          </div>
        </section>

        <div className="mx-auto grid max-w-6xl items-start gap-5 lg:grid-cols-[1.2fr_0.8fr]">
          <section
            className={`group relative overflow-hidden rounded-[2rem] border border-blue-200/15 bg-[#0d1020]/90 p-5 shadow-[0_30px_100px_-45px_rgba(76,105,255,.5)] backdrop-blur-xl transition duration-500 hover:-translate-y-0.5 hover:border-blue-200/25 sm:p-8 ${justClaimed ? "ring-1 ring-emerald-300/40" : ""}`}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute -right-20 -top-28 h-80 w-80 rounded-full bg-violet-500/15 blur-[100px] transition duration-700 group-hover:bg-violet-400/20"
            />
            <div
              aria-hidden
              className="pointer-events-none absolute -left-28 bottom-0 h-52 w-52 rounded-full bg-blue-500/[0.07] blur-[80px]"
            />
            <div className="relative">
              <div className="mb-7 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/45">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-300 shadow-[0_0_10px_#93c5fd]" />{" "}
                  Daily drop
                </div>
                <span className="rounded-full border border-white/[0.08] bg-white/[0.035] px-3 py-1 text-[10px] font-medium text-white/45">
                  Passport exclusive
                </span>
              </div>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-white/45">
                    {record.lastClaimAt === null ? "First claim" : "Accruing toward next claim"}
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="bg-gradient-to-r from-white via-blue-100 to-blue-300 bg-clip-text text-4xl font-semibold tracking-tight text-transparent sm:text-6xl">
                      {canShowPending ? pendingPoints.toFixed(6) : "—"}
                    </span>
                    <span className="text-sm font-medium text-blue-200/75">Point ORVEX</span>
                  </div>
                  <div className="mt-2 text-xs text-white/40">
                    {DAILY_REWARD.toFixed(4)} Point per 24 hours · updates every second
                  </div>
                </div>
                <div className="grid h-16 w-16 place-items-center rounded-[1.35rem] border border-blue-200/20 bg-gradient-to-br from-blue-300/[0.12] to-violet-300/[0.08] text-blue-100 shadow-[0_0_35px_-14px_rgba(96,165,250,.8)] transition duration-500 group-hover:rotate-3 group-hover:scale-105">
                  <Coins className="h-8 w-8" />
                </div>
              </div>

              <div className="my-7 h-px bg-gradient-to-r from-transparent via-white/10 to-transparent" />

              {!isConnected ? (
                <AccessMessage
                  icon={<Wallet className="h-5 w-5" />}
                  title="Connect your wallet"
                  message="Connect to check your ORVEX Passport and unlock Point."
                  action={
                    <Button
                      onClick={() => setWalletOpen(true)}
                      className="mt-5 h-11 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-white hover:brightness-110 sm:w-auto sm:px-8"
                    >
                      Connect wallet <ArrowRight className="h-4 w-4" />
                    </Button>
                  }
                />
              ) : ownership.isLoading ? (
                <div
                  role="status"
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-6 text-center"
                >
                  <LoaderCircle className="mx-auto h-6 w-6 animate-spin text-blue-300" />
                  <p className="mt-3 text-sm text-white/65">Checking Passport ownership on Base…</p>
                </div>
              ) : ownership.isError ? (
                <AccessMessage
                  icon={<RefreshCw className="h-5 w-5" />}
                  title="Could not verify NFT ownership"
                  message="Base network could not be reached. Your claim stays locked until ownership is verified."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => ownership.refetch()}
                      className="mt-4 rounded-xl border-white/10 bg-white/[0.04] text-white hover:bg-white/10"
                    >
                      <RefreshCw className="h-4 w-4" /> Try again
                    </Button>
                  }
                />
              ) : balanceError ? (
                <AccessMessage
                  icon={<RefreshCw className="h-5 w-5" />}
                  title="Could not load Point balance"
                  message="Your balance and claim status are unavailable. Please try again later."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => window.location.reload()}
                      className="mt-4 rounded-xl border-white/10 bg-white/[0.04] text-white hover:bg-white/10"
                    >
                      <RefreshCw className="h-4 w-4" /> Try again
                    </Button>
                  }
                />
              ) : !isHolder ? (
                <AccessMessage
                  icon={<LockKeyhole className="h-5 w-5" />}
                  title="NFT Required"
                  message="You need to hold the NFT to access Point"
                  action={
                    <Button
                      disabled
                      className="mt-5 h-11 w-full rounded-xl bg-white/[0.08] text-white/40 sm:w-auto sm:px-8"
                    >
                      <LockKeyhole className="h-4 w-4" /> Claim locked
                    </Button>
                  }
                />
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
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : remaining > 0 ? (
                      <Clock3 className="h-4 w-4" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {remaining > 0
                      ? `Claim available in ${formatCountdown(remaining)}`
                      : claiming
                        ? "Confirming claim…"
                        : "Claim Daily Point"}
                  </Button>
                  <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-black/10 p-3 text-xs">
                    <div>
                      <p className="text-white/40">Accrual rate</p>
                      <p className="mt-1 font-mono text-white/80">
                        {(DAILY_REWARD / 24).toFixed(6)} / hour
                      </p>
                    </div>
                    <div>
                      <p className="text-white/40">Next claim (hh:mm:ss)</p>
                      <p className="mt-1 font-mono text-blue-200">{formatCountdown(remaining)}</p>
                    </div>
                  </div>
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
            <section className="relative overflow-hidden rounded-[1.75rem] border border-white/[0.09] bg-gradient-to-br from-[#11182b]/95 via-[#0d1020]/95 to-[#17132a]/90 p-5 shadow-[0_20px_65px_-45px_rgba(129,140,248,.4)] backdrop-blur-xl transition duration-300 hover:border-white/15 sm:p-6">
              <div
                aria-hidden
                className="pointer-events-none absolute -right-16 -top-20 h-40 w-40 rounded-full bg-indigo-400/10 blur-[60px]"
              />
              <div className="relative flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/55">
                    <Coins className="h-4 w-4 text-blue-300" /> Your Point ORVEX
                  </div>
                  <div className="mt-4 bg-gradient-to-r from-white via-blue-100 to-violet-200 bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
                    {balanceLoading
                      ? "••••"
                      : balanceError
                        ? "Unavailable"
                        : isConnected
                          ? record.totalPoints.toFixed(4)
                          : "—"}
                  </div>
                  <div className="mt-1 text-xs text-white/40">
                    {balanceError
                      ? "Could not load your balance"
                      : isConnected
                        ? "Claimed points · stored off-chain"
                        : "Connect a wallet to view your balance"}
                  </div>
                </div>
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-violet-200/15 bg-violet-300/[0.06] text-violet-200/80">
                  <Sparkles className="h-4 w-4" />
                </div>
              </div>
              <div className="relative mt-5 h-px bg-white/[0.08]" />
              <div className="mt-4 flex items-center justify-between gap-3 text-xs">
                <span className="text-white/45">Last claim</span>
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

            <section className="rounded-[1.75rem] border border-white/[0.09] bg-[#0d1020]/75 p-5 backdrop-blur-xl transition duration-300 hover:border-violet-200/20 sm:p-6">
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

        <p className="mx-auto mt-6 max-w-6xl rounded-xl border border-emerald-200/10 bg-emerald-200/[0.025] px-4 py-3 text-center text-[11px] leading-5 text-white/45">
          <span className="font-semibold text-emerald-200/75">How it works.</span> Your first claim
          is available immediately. After that, the next reward accrues over 24 hours, up to{" "}
          {DAILY_REWARD.toFixed(4)} Point. The live amount is an estimate; points are added to your
          off-chain balance when you claim. Passport ownership is checked on Base at claim time.
        </p>
      </div>
      <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

function AccessMessage({
  icon,
  title,
  message,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  message: string;
  action: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-5 text-center sm:p-7">
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.06] text-white/60">
        {icon}
      </div>
      <h2 className="mt-4 text-lg font-semibold text-white">{title}</h2>
      <p className="mt-2 text-sm text-white/50">{message}</p>
      {action}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  useAccount,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
  useSignMessage,
} from "wagmi";
import { formatEther, parseEther } from "viem";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Clock3,
  ExternalLink,
  Gem,
  LoaderCircle,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { WalletModal } from "@/components/wallet/ConnectButton";
import { base } from "@/lib/chain";
import { createPassportProof } from "@/lib/nftClaimProof";
import { getAdminPassportClaims, recordPassportClaim } from "@/lib/nftClaims.functions";

const passportArt =
  "https://cdn.builder.io/api/v1/image/assets%2F9d3f5d2ab86a4b8d918d0e683ad653ff%2Ff88b966a30dc4eb78440507ab38327a0?format=webp&width=800&height=1200";

const CONTRACT = "0xAd348989FBe2A3d0daAAbca904261b9408FB9D01" as const;
const TOKEN_ID = 0n;
const MAX_SUPPLY = 500n;
const DISPLAY_PRICE = parseEther("0.0007");
const NFT_ADMIN_WALLETS = new Set([
  "0xd0665f8a013231a37f966991cb87924d0e193bc2",
  "0x30d383f508d6521b73c380af2add4bc585f2e57",
]);
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const;
const NATIVE_TOKEN = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" as const;
const EMPTY_PROOF = {
  proof: [] as `0x${string}`[],
  quantityLimitPerWallet: 0n,
  pricePerToken: 0n,
  currency: ZERO_ADDRESS,
};

const mintAbi = [
  {
    type: "function",
    name: "getActiveClaimConditionId",
    stateMutability: "view",
    inputs: [{ name: "_tokenId", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "getClaimConditionById",
    stateMutability: "view",
    inputs: [
      { name: "_tokenId", type: "uint256" },
      { name: "_conditionId", type: "uint256" },
    ],
    outputs: [
      {
        name: "condition",
        type: "tuple",
        components: [
          { name: "startTimestamp", type: "uint256" },
          { name: "maxClaimableSupply", type: "uint256" },
          { name: "supplyClaimed", type: "uint256" },
          { name: "quantityLimitPerWallet", type: "uint256" },
          { name: "merkleRoot", type: "bytes32" },
          { name: "pricePerToken", type: "uint256" },
          { name: "currency", type: "address" },
          { name: "metadata", type: "string" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getSupplyClaimedByWallet",
    stateMutability: "view",
    inputs: [
      { name: "_tokenId", type: "uint256" },
      { name: "_conditionId", type: "uint256" },
      { name: "_claimer", type: "address" },
    ],
    outputs: [{ name: "supplyClaimedByWallet", type: "uint256" }],
  },
  {
    type: "function",
    name: "totalSupply",
    stateMutability: "view",
    inputs: [{ name: "_tokenId", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "maxTotalSupply",
    stateMutability: "view",
    inputs: [{ name: "_tokenId", type: "uint256" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "claim",
    stateMutability: "payable",
    inputs: [
      { name: "_receiver", type: "address" },
      { name: "_tokenId", type: "uint256" },
      { name: "_quantity", type: "uint256" },
      { name: "_currency", type: "address" },
      { name: "_pricePerToken", type: "uint256" },
      {
        name: "_allowlistProof",
        type: "tuple",
        components: [
          { name: "proof", type: "bytes32[]" },
          { name: "quantityLimitPerWallet", type: "uint256" },
          { name: "pricePerToken", type: "uint256" },
          { name: "currency", type: "address" },
        ],
      },
      { name: "_data", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

export const Route = createFileRoute("/mint")({
  component: MintPage,
  head: () => ({
    meta: [
      { title: "ORVEX Passport NFT — Mint on Base" },
      { name: "description", content: "Mint your ORVEX Passport NFT on Base." },
    ],
  }),
});

function MintPage() {
  const [quantity, setQuantity] = useState(1n);
  const [walletOpen, setWalletOpen] = useState(false);
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>();
  const [txError, setTxError] = useState("");
  const [claimSaveState, setClaimSaveState] = useState<"pending" | "saved" | "error" | null>(null);
  const [adminClaims, setAdminClaims] = useState<Array<{
    wallet_address: string;
    quantity: number;
    claimed_at: string;
    tx_hash: string;
    token_id: string;
  }> | null>(null);
  const [adminError, setAdminError] = useState("");
  const { address, isConnected, chainId } = useAccount();
  const { signMessageAsync, isPending: isSigning } = useSignMessage();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const { writeContractAsync, isPending: isMinting } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ chainId: base.id, hash: txHash });

  const activeId = useReadContract({
    address: CONTRACT,
    abi: mintAbi,
    functionName: "getActiveClaimConditionId",
    args: [TOKEN_ID],
    chainId: base.id,
    query: { refetchInterval: 20_000 },
  });
  const conditionQuery = useReadContract({
    address: CONTRACT,
    abi: mintAbi,
    functionName: "getClaimConditionById",
    args: activeId.data !== undefined ? [TOKEN_ID, activeId.data] : undefined,
    chainId: base.id,
    query: { enabled: activeId.data !== undefined, refetchInterval: 20_000 },
  });
  const condition = conditionQuery.data;
  const supply = useReadContract({
    address: CONTRACT,
    abi: mintAbi,
    functionName: "totalSupply",
    args: [TOKEN_ID],
    chainId: base.id,
    query: { refetchInterval: 20_000 },
  });
  const onchainCap = useReadContract({
    address: CONTRACT,
    abi: mintAbi,
    functionName: "maxTotalSupply",
    args: [TOKEN_ID],
    chainId: base.id,
    query: { refetchInterval: 60_000 },
  });
  const walletClaimed = useReadContract({
    address: CONTRACT,
    abi: mintAbi,
    functionName: "getSupplyClaimedByWallet",
    args: activeId.data !== undefined && address ? [TOKEN_ID, activeId.data, address] : undefined,
    chainId: base.id,
    query: { enabled: activeId.data !== undefined && !!address, refetchInterval: 20_000 },
  });

  const cap = onchainCap.data && onchainCap.data > 0n ? onchainCap.data : MAX_SUPPLY;
  const minted = supply.data ?? 0n;
  const supplyLoaded = supply.data !== undefined;
  const price = condition?.pricePerToken ?? DISPLAY_PRICE;
  const currency = condition?.currency.toLowerCase();
  const isBase = chainId === base.id;
  const isNftAdmin = !!address && NFT_ADMIN_WALLETS.has(address.toLowerCase());
  const saleLoaded = !!condition && !activeId.isError && !conditionQuery.isError;
  const saleLoading =
    activeId.isLoading || (activeId.data !== undefined && conditionQuery.isLoading);
  const isNativeSale = currency === NATIVE_TOKEN;
  const remaining = cap > minted ? cap - minted : 0n;
  const walletLimit = condition?.quantityLimitPerWallet ?? 0n;
  const walletRemaining =
    walletLimit > 0n && walletClaimed.data !== undefined
      ? walletLimit > walletClaimed.data
        ? walletLimit - walletClaimed.data
        : 0n
      : 5n;
  const walletLimitLoaded = walletLimit === 0n || walletClaimed.data !== undefined;
  const saleStarted = !!condition && condition.startTimestamp * 1000n <= BigInt(Date.now());
  const phaseRemaining =
    condition && condition.maxClaimableSupply > 0n
      ? condition.maxClaimableSupply > condition.supplyClaimed
        ? condition.maxClaimableSupply - condition.supplyClaimed
        : 0n
      : 5n;
  const maxSelectable = [5n, remaining, walletRemaining, phaseRemaining].reduce(
    (min, value) => (value < min ? value : min),
    5n,
  );
  const totalPrice = price * quantity;
  const progress = cap > 0n ? Number((minted * 10_000n) / cap) / 100 : 0;
  const hasAllowlist = !!condition && condition.merkleRoot !== `0x${"0".repeat(64)}`;
  const isSoldOut = remaining === 0n;

  useEffect(() => {
    if (!receipt.isSuccess || !txHash || !address) return;
    let active = true;
    setClaimSaveState("pending");
    void recordPassportClaim({ data: { wallet: address, transactionHash: txHash } })
      .then((result) => {
        if (active) setClaimSaveState(result.ok ? "saved" : "error");
      })
      .catch(() => {
        if (active) setClaimSaveState("error");
      });
    return () => {
      active = false;
    };
  }, [receipt.isSuccess, txHash, address]);

  const loadAdminClaims = async () => {
    if (!address) return;
    setAdminError("");
    const proofMessage = createPassportProof(address, "admin");
    try {
      const proofSignature = await signMessageAsync({ message: proofMessage });
      const result = await getAdminPassportClaims({
        data: { wallet: address, proofMessage, proofSignature },
      });
      if (result.ok) setAdminClaims(result.claims);
      else setAdminError(result.error);
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : "Wallet authorization failed.");
    }
  };

  const status = useMemo(() => {
    if (receipt.isSuccess) return "Passport minted successfully";
    if (receipt.isLoading || isMinting) return "Confirm the transaction in your wallet";
    if (txHash) return "Transaction submitted";
    return "Your passport, onchain";
  }, [receipt.isLoading, receipt.isSuccess, isMinting, txHash]);

  const mint = async () => {
    if (
      !address ||
      !condition ||
      !isBase ||
      !saleStarted ||
      !isNativeSale ||
      !walletLimitLoaded ||
      hasAllowlist ||
      quantity > maxSelectable
    )
      return;
    setTxError("");
    setTxHash(undefined);
    try {
      const hash = await writeContractAsync({
        address: CONTRACT,
        abi: mintAbi,
        functionName: "claim",
        args: [address, TOKEN_ID, quantity, condition.currency, price, EMPTY_PROOF, "0x"],
        chainId: base.id,
        value: totalPrice,
      });
      setTxHash(hash);
    } catch (error) {
      setTxError(
        error instanceof Error ? error.message : "Mint transaction could not be submitted.",
      );
    }
  };

  const canMint =
    isConnected &&
    isBase &&
    saleLoaded &&
    saleStarted &&
    supplyLoaded &&
    walletLimitLoaded &&
    isNativeSale &&
    !hasAllowlist &&
    !isSoldOut &&
    quantity <= maxSelectable &&
    !isMinting &&
    !receipt.isLoading;

  return (
    <div className="relative min-h-[calc(100vh-8rem)] overflow-hidden px-4 py-10 sm:px-6 sm:py-14">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-40 top-10 h-96 w-96 rounded-full bg-blue-600/15 blur-[120px]" />
        <div className="absolute -right-40 top-40 h-96 w-96 rounded-full bg-violet-600/20 blur-[120px]" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(112,146,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(112,146,255,0.035)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:linear-gradient(to_bottom,black,transparent_75%)]" />
      </div>

      <div className="relative mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-300/15 bg-blue-400/[0.06] px-3 py-1.5 text-xs font-medium text-blue-100/80">
            <span className="h-2 w-2 rounded-full bg-blue-400 shadow-[0_0_12px_#60a5fa]" />
            Built on Base
          </div>
          {isConnected ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 font-mono text-xs text-white/65">
                {address?.slice(0, 6)}…{address?.slice(-4)}
              </span>
              {!isBase && (
                <Button
                  onClick={() => switchChain({ chainId: base.id })}
                  disabled={isSwitching}
                  className="rounded-full bg-blue-500 text-white hover:bg-blue-400"
                >
                  {isSwitching ? "Switching…" : "Switch to Base"}
                </Button>
              )}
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
        </div>

        <div className="grid items-center gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-12">
          <section className="relative mx-auto w-full max-w-xl">
            <div className="absolute -inset-5 rounded-[2.5rem] bg-gradient-to-br from-blue-500/25 via-violet-500/20 to-transparent blur-2xl" />
            <div className="relative overflow-hidden rounded-[2rem] border border-white/10 bg-[#090b18] p-2 shadow-[0_30px_100px_-35px_rgba(50,78,230,.55)]">
              <div className="relative aspect-[4/5] overflow-hidden rounded-[1.5rem]">
                <img
                  src={passportArt}
                  alt="ORVEX Passport NFT artwork"
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#060713]/90 via-transparent to-[#060713]/10" />
                <div className="absolute left-5 top-5 flex items-center gap-2 rounded-full border border-white/15 bg-black/35 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-white/85 backdrop-blur-md">
                  <Gem className="h-3.5 w-3.5 text-blue-300" /> Genesis collection
                </div>
                <div className="absolute inset-x-6 bottom-6">
                  <div className="text-xs font-medium uppercase tracking-[0.28em] text-blue-200/80">
                    ORVEX · 001
                  </div>
                  <div className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                    Passport
                  </div>
                  <div className="mt-2 text-sm text-white/60">
                    A mark of your place in the ORVEX universe.
                  </div>
                </div>
              </div>
            </div>
            <div className="absolute -bottom-4 -right-3 hidden rounded-2xl border border-white/10 bg-[#11152a]/90 px-4 py-3 shadow-xl backdrop-blur-xl sm:block">
              <div className="flex items-center gap-2 text-xs text-white/55">
                <ShieldCheck className="h-4 w-4 text-blue-300" /> Verified collection
              </div>
              <div className="mt-1 font-mono text-[11px] text-white/75">
                {CONTRACT.slice(0, 8)}…{CONTRACT.slice(-6)}
              </div>
            </div>
          </section>

          <section className="mx-auto w-full max-w-lg">
            <div className="mb-6">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-blue-200/70">
                <span className="h-px w-7 bg-blue-300/60" />
                The ORVEX collection
              </div>
              <h1 className="text-4xl font-semibold tracking-[-0.04em] text-white sm:text-5xl">
                Your passport
                <br />
                <span className="bg-gradient-to-r from-blue-300 via-indigo-300 to-violet-300 bg-clip-text text-transparent">
                  to what’s next.
                </span>
              </h1>
              <p className="mt-4 max-w-md text-sm leading-6 text-white/55 sm:text-base">
                Claim your ORVEX Passport NFT on Base and carry your membership onchain. One
                collection, a limited supply, yours to keep.
              </p>
            </div>

            <div className="rounded-[1.75rem] border border-white/10 bg-[#0d1020]/85 p-5 shadow-[0_24px_80px_-45px_rgba(73,96,255,.6)] backdrop-blur-xl sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.16em] text-white/45">
                    Mint price
                  </div>
                  <div className="mt-1 text-3xl font-semibold tracking-tight text-white">
                    {saleLoaded ? formatEther(price) : "—"}{" "}
                    {saleLoaded && (
                      <span className="text-lg text-white/55">
                        {isNativeSale ? "ETH" : "ERC-20"}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-white/40">per passport · plus network gas</div>
                </div>
                <div className="rounded-2xl border border-blue-300/15 bg-blue-400/[0.08] p-3 text-blue-200">
                  <Gem className="h-5 w-5" />
                </div>
              </div>

              <div className="mt-6 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
                <div className="mb-3 flex items-center justify-between text-sm">
                  <span className="text-white/65">Collection supply</span>
                  <span className="font-mono text-white">
                    {!supplyLoaded ? "—" : minted.toString()}{" "}
                    <span className="text-white/35">/ {cap.toString()}</span>
                  </span>
                </div>
                <Progress
                  value={Math.min(progress, 100)}
                  className="h-2 bg-white/10 [&>div]:bg-gradient-to-r [&>div]:from-blue-500 [&>div]:to-violet-500"
                />
                <div className="mt-2 flex justify-between text-[11px] text-white/35">
                  <span>
                    {!supplyLoaded
                      ? "Loading live supply…"
                      : `${Math.max(0, Number(cap - (minted < cap ? minted : cap)))} remaining`}
                  </span>
                  <span>{Math.min(progress, 100).toFixed(1)}% minted</span>
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-white">Quantity</div>
                  <div className="mt-1 text-xs text-white/40">Up to 5 per transaction</div>
                </div>
                <div className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1">
                  <button
                    aria-label="Decrease quantity"
                    onClick={() => setQuantity((value) => (value > 1n ? value - 1n : 1n))}
                    disabled={quantity <= 1n}
                    className="grid h-9 w-9 place-items-center rounded-full text-white/70 transition hover:bg-white/10 disabled:opacity-30"
                  >
                    <ArrowDownRight className="h-4 w-4" />
                  </button>
                  <span aria-live="polite" className="w-7 text-center font-mono text-sm text-white">
                    {quantity.toString()}
                  </span>
                  <button
                    aria-label="Increase quantity"
                    onClick={() =>
                      setQuantity((value) =>
                        value < 5n && value < maxSelectable ? value + 1n : value,
                      )
                    }
                    disabled={quantity >= 5n || quantity >= maxSelectable}
                    className="grid h-9 w-9 place-items-center rounded-full text-white/70 transition hover:bg-white/10 disabled:opacity-30"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="my-5 h-px bg-white/[0.08]" />
              <div className="mb-4 flex items-center justify-between text-sm">
                <span className="text-white/50">Total</span>
                <span className="font-semibold text-white">
                  {saleLoaded && isNativeSale ? `${formatEther(totalPrice)} ETH` : "—"}
                </span>
              </div>

              {!isConnected ? (
                <Button
                  onClick={() => setWalletOpen(true)}
                  className="h-12 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-sm font-semibold text-white shadow-[0_8px_28px_-12px_rgba(94,106,255,.9)] hover:brightness-110"
                >
                  <Wallet className="mr-2 h-4 w-4" />
                  Connect wallet to mint
                </Button>
              ) : !isBase ? (
                <Button
                  onClick={() => switchChain({ chainId: base.id })}
                  disabled={isSwitching}
                  className="h-12 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-white hover:brightness-110"
                >
                  {isSwitching ? "Switching network…" : "Switch wallet to Base"}
                </Button>
              ) : (
                <Button
                  onClick={mint}
                  disabled={!canMint}
                  className="h-12 w-full rounded-xl bg-gradient-to-r from-blue-500 to-violet-500 text-sm font-semibold text-white shadow-[0_8px_28px_-12px_rgba(94,106,255,.9)] hover:brightness-110 disabled:opacity-40"
                >
                  {isMinting || receipt.isLoading ? (
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                  ) : receipt.isSuccess ? (
                    <Check className="mr-2 h-4 w-4" />
                  ) : (
                    <Gem className="mr-2 h-4 w-4" />
                  )}
                  {isSoldOut
                    ? "Sold out"
                    : saleLoading
                      ? "Loading sale…"
                      : !saleLoaded
                        ? "Sale unavailable"
                        : !saleStarted
                          ? "Sale not live"
                          : hasAllowlist
                            ? "Allowlist required"
                            : !isNativeSale
                              ? "ETH mint unavailable"
                              : isMinting || receipt.isLoading
                                ? "Minting…"
                                : `Mint ${quantity.toString()} for ${formatEther(totalPrice)} ETH`}
                </Button>
              )}

              <div className="mt-4 flex items-center justify-center gap-2 text-[11px] text-white/35">
                <Clock3 className="h-3.5 w-3.5" />
                Mint is confirmed by your wallet on Base
              </div>
              {!saleLoaded && !saleLoading && (
                <p className="mt-3 text-center text-xs text-amber-200/75">
                  Sale details could not be loaded. The sale may be inactive or the Base network may
                  be unavailable. Please try again.
                </p>
              )}
              {saleLoaded && !saleStarted && (
                <p className="mt-3 text-center text-xs text-amber-200/75">
                  The claim window has not started yet.
                </p>
              )}
              {supply.isError && (
                <p className="mt-3 text-center text-xs text-amber-200/75">
                  Live supply could not be loaded from Base.
                </p>
              )}
              {hasAllowlist && (
                <p className="mt-3 text-center text-xs text-amber-200/75">
                  This sale requires an allowlist proof. Public mint is unavailable.
                </p>
              )}
              {!isNativeSale && saleLoaded && (
                <p className="mt-3 text-center text-xs text-amber-200/75">
                  The active claim condition uses a token other than ETH. Mint is paused to avoid an
                  incorrect payment.
                </p>
              )}
              {txError && (
                <p role="alert" className="mt-3 break-words text-center text-xs text-rose-300">
                  {txError}
                </p>
              )}
              {claimSaveState === "pending" && (
                <p className="mt-3 text-center text-xs text-white/45">
                  Saving the verified claim record…
                </p>
              )}
              {claimSaveState === "saved" && (
                <p className="mt-3 text-center text-xs text-emerald-300/80">
                  Verified original-minter record saved.
                </p>
              )}
              {claimSaveState === "error" && (
                <p role="alert" className="mt-3 text-center text-xs text-amber-200/75">
                  Mint confirmed, but the private registry could not save the record. Contact an
                  administrator.
                </p>
              )}
              {(txHash || receipt.isSuccess) && txHash && (
                <a
                  href={`${base.blockExplorers.default.url}/tx/${txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 flex items-center justify-center gap-1.5 text-xs text-blue-200 hover:text-white"
                >
                  {status}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {receipt.isError && (
                <p role="alert" className="mt-3 text-center text-xs text-rose-300">
                  Transaction was not confirmed. Check the Base explorer or try again.
                </p>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] text-white/35">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-blue-300/60" />
                Non-custodial mint
              </span>
              <span>ERC-1155</span>
              <span className="font-mono">Base Mainnet</span>
            </div>
          </section>
        </div>

        {isNftAdmin && (
          <section className="mt-12 rounded-3xl border border-blue-300/15 bg-[#0d1020]/80 p-5 backdrop-blur-xl sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Private Passport registry</h2>
                <p className="mt-1 text-xs text-white/45">
                  Visible only after this admin wallet signs an access request.
                </p>
              </div>
              <Button
                onClick={loadAdminClaims}
                disabled={isSigning}
                className="rounded-xl bg-blue-500 text-white hover:bg-blue-400"
              >
                {isSigning
                  ? "Waiting for signature…"
                  : adminClaims
                    ? "Refresh private list"
                    : "Sign to view list"}
              </Button>
            </div>
            {adminError && (
              <p role="alert" className="mt-4 text-sm text-rose-300">
                {adminError}
              </p>
            )}
            {adminClaims &&
              (adminClaims.length ? (
                <div className="mt-5 overflow-x-auto rounded-xl border border-white/10">
                  <table className="w-full min-w-[620px] text-left text-xs">
                    <thead className="bg-white/[0.04] text-white/50">
                      <tr>
                        <th className="px-4 py-3 font-medium">Original minter</th>
                        <th className="px-4 py-3 font-medium">Quantity</th>
                        <th className="px-4 py-3 font-medium">Claimed</th>
                        <th className="px-4 py-3 font-medium">Transaction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {adminClaims.map((claim) => (
                        <tr
                          key={`${claim.tx_hash}-${claim.wallet_address}`}
                          className="border-t border-white/[0.06] text-white/75"
                        >
                          <td className="px-4 py-3 font-mono">
                            {claim.wallet_address.slice(0, 8)}…{claim.wallet_address.slice(-6)}
                          </td>
                          <td className="px-4 py-3">{claim.quantity}</td>
                          <td className="px-4 py-3">
                            {new Date(claim.claimed_at).toLocaleString()}
                          </td>
                          <td className="px-4 py-3">
                            <a
                              href={`${base.blockExplorers.default.url}/tx/${claim.tx_hash}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-200 hover:text-white"
                            >
                              View transaction
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-5 text-sm text-white/50">
                  No Passport claims have been saved yet.
                </p>
              ))}
          </section>
        )}
      </div>

      <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />
    </div>
  );
}

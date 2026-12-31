import { createServerFn } from "@tanstack/react-start";
import { createPublicClient, http, parseEventLogs, verifyMessage } from "viem";
import { base } from "viem/chains";
import { z } from "zod";

const CONTRACT = "0xAd348989FBe2A3d0daAAbca904261b9408FB9D01" as const;
const ADMINS = new Set([
  "0xd0665f8a013231a37f966991cb87924d0e193bc2",
  "0x30d383f508d6521b73c380af2add4bc585f2e57",
]);
const walletSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const txHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const signatureSchema = z.string().regex(/^0x[a-fA-F0-9]{130}$/);

const claimEventAbi = [
  {
    type: "event",
    name: "TokensClaimed",
    inputs: [
      { indexed: true, name: "claimConditionIndex", type: "uint256" },
      { indexed: true, name: "claimer", type: "address" },
      { indexed: true, name: "receiver", type: "address" },
      { indexed: false, name: "tokenId", type: "uint256" },
      { indexed: false, name: "quantityClaimed", type: "uint256" },
    ],
  },
] as const;

async function verifyAdminProof(wallet: string, message: string, signature: string) {
  const match = message.match(
    /^ORVEX Passport private claim registry access\nWallet: (0x[a-f0-9]{40})\nIssued At: (\d{13})\nNonce: ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/,
  );
  if (!match || match[1] !== wallet.toLowerCase() || !ADMINS.has(wallet.toLowerCase())) return null;
  const issuedAt = Number(match[2]);
  if (issuedAt > Date.now() + 30_000 || Date.now() - issuedAt > 2 * 60_000) return null;

  try {
    const valid = await verifyMessage({
      address: wallet as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
    return valid ? match[3] : null;
  } catch {
    return null;
  }
}

export const recordPassportClaim = createServerFn({ method: "POST" })
  .validator((input) =>
    z.object({ wallet: walletSchema, transactionHash: txHashSchema }).parse(input),
  )
  .handler(async ({ data }) => {
    const wallet = data.wallet.toLowerCase();
    const publicClient = createPublicClient({ chain: base, transport: http() });
    let receipt;
    try {
      receipt = await publicClient.getTransactionReceipt({
        hash: data.transactionHash as `0x${string}`,
      });
    } catch {
      return { ok: false, error: "Could not find the confirmed mint transaction on Base." };
    }
    if (receipt.status !== "success")
      return { ok: false, error: "The mint transaction did not succeed." };

    const events = parseEventLogs({
      abi: claimEventAbi,
      logs: receipt.logs,
      eventName: "TokensClaimed",
      strict: true,
    });
    const matching = events.filter(
      (event) =>
        event.address.toLowerCase() === CONTRACT.toLowerCase() &&
        event.args.claimer.toLowerCase() === wallet &&
        event.args.tokenId === 0n,
    );
    if (matching.length === 0)
      return {
        ok: false,
        error: "This transaction has no Passport claim for the connected wallet.",
      };

    const block = await publicClient.getBlock({ blockNumber: receipt.blockNumber });
    const claimedAt = new Date(Number(block.timestamp) * 1000).toISOString();
    const rows = matching.map((event) => ({
      tx_hash: data.transactionHash.toLowerCase(),
      log_index: event.logIndex,
      wallet_address: wallet,
      token_id: event.args.tokenId.toString(),
      quantity: Number(event.args.quantityClaimed),
      block_number: receipt.blockNumber.toString(),
      claimed_at: claimedAt,
    }));

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("nft_claims")
      .upsert(rows, { onConflict: "tx_hash,log_index", ignoreDuplicates: true });
    if (error)
      return { ok: false, error: "The verified claim could not be saved to the private registry." };
    return { ok: true, saved: rows.length };
  });

export const getOwnPassportClaim = createServerFn({ method: "POST" })
  .validator((input) =>
    z
      .object({
        wallet: walletSchema,
        proofMessage: z.string().min(1).max(512),
        proofSignature: signatureSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const match = data.proofMessage.match(
      /^ORVEX Passport OG status check\nWallet: (0x[a-f0-9]{40})\nIssued At: (\d{13})\nNonce: ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/,
    );
    if (!match || match[1] !== data.wallet.toLowerCase())
      return { ok: false as const, claim: null };
    const issuedAt = Number(match[2]);
    if (issuedAt > Date.now() + 30_000 || Date.now() - issuedAt > 2 * 60_000)
      return { ok: false as const, claim: null };
    let valid = false;
    try {
      valid = await verifyMessage({
        address: data.wallet as `0x${string}`,
        message: data.proofMessage,
        signature: data.proofSignature as `0x${string}`,
      });
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false as const, claim: null };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: nonceError } = await supabaseAdmin.from("nft_admin_nonces").insert({
      nonce: match[3],
      expires_at: new Date(Date.now() + 2 * 60_000).toISOString(),
    });
    if (nonceError) return { ok: false as const, claim: null };
    await supabaseAdmin
      .from("nft_admin_nonces")
      .delete()
      .lt("expires_at", new Date().toISOString());

    const { data: claim, error } = await supabaseAdmin
      .from("nft_claims")
      .select("wallet_address, quantity, claimed_at, tx_hash")
      .eq("wallet_address", data.wallet.toLowerCase())
      .order("claimed_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Could not load Passport claim status.");
    return { ok: true as const, claim };
  });

export const getAdminPassportClaims = createServerFn({ method: "POST" })
  .validator((input) =>
    z
      .object({
        wallet: walletSchema,
        proofMessage: z.string().min(1).max(512),
        proofSignature: signatureSchema,
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const nonce = await verifyAdminProof(data.wallet, data.proofMessage, data.proofSignature);
    if (!nonce)
      return {
        ok: false as const,
        error: "Admin wallet signature is invalid or expired.",
        claims: [],
      };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: nonceError } = await supabaseAdmin.from("nft_admin_nonces").insert({
      nonce,
      expires_at: new Date(Date.now() + 2 * 60_000).toISOString(),
    });
    if (nonceError)
      return { ok: false as const, error: "This wallet proof has already been used.", claims: [] };
    await supabaseAdmin
      .from("nft_admin_nonces")
      .delete()
      .lt("expires_at", new Date().toISOString());

    const { data: claims, error } = await supabaseAdmin
      .from("nft_claims")
      .select("wallet_address, quantity, claimed_at, tx_hash, token_id")
      .order("claimed_at", { ascending: false })
      .limit(500);
    if (error)
      return {
        ok: false as const,
        error: "Could not load the private Passport registry.",
        claims: [],
      };
    return { ok: true as const, claims: claims ?? [] };
  });

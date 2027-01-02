import { createServerFn } from "@tanstack/react-start";
import { createPublicClient, http, verifyMessage } from "viem";
import { base } from "viem/chains";
import { z } from "zod";

const NFT_CONTRACT = "0xAd348989FBe2A3d0daAAbca904261b9408FB9D01" as const;
const NFT_TOKEN_ID = 0n;
const walletSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const signatureSchema = z.string().regex(/^0x[a-fA-F0-9]{130}$/);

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

function parseClaimProof(wallet: string, message: string) {
  const match = message.match(
    /^ORVEX Point daily claim\nWallet: (0x[a-f0-9]{40})\nIssued At: (\d{13})\nNonce: ([0-9a-f-]{36})$/,
  );
  if (!match || match[1] !== wallet.toLowerCase()) return null;

  const issuedAt = Number(match[2]);
  if (issuedAt > Date.now() + 30_000 || Date.now() - issuedAt > 2 * 60_000) return null;
  return match[3];
}

export const claimDailyPoint = createServerFn({ method: "POST" })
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
    const wallet = data.wallet.toLowerCase();
    const nonce = parseClaimProof(wallet, data.proofMessage);
    if (!nonce) return { ok: false as const, error: "Wallet proof is invalid or expired." };

    let signatureValid = false;
    try {
      signatureValid = await verifyMessage({
        address: wallet as `0x${string}`,
        message: data.proofMessage,
        signature: data.proofSignature as `0x${string}`,
      });
    } catch {
      signatureValid = false;
    }
    if (!signatureValid)
      return { ok: false as const, error: "Wallet signature could not be verified." };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: nonceError } = await supabaseAdmin.from("nft_point_nonces").insert({
      nonce,
      wallet_address: wallet,
      expires_at: new Date(Date.now() + 2 * 60_000).toISOString(),
    });
    if (nonceError)
      return {
        ok: false as const,
        error:
          nonceError.code === "23505"
            ? "This wallet proof has already been used."
            : "Could not save the wallet proof. Please try again.",
      };

    await supabaseAdmin
      .from("nft_point_nonces")
      .delete()
      .lt("expires_at", new Date().toISOString());

    const publicClient = createPublicClient({ chain: base, transport: http() });
    let balance: bigint;
    try {
      balance = await publicClient.readContract({
        address: NFT_CONTRACT,
        abi: erc1155Abi,
        functionName: "balanceOf",
        args: [wallet as `0x${string}`, NFT_TOKEN_ID],
      });
    } catch {
      return { ok: false as const, error: "Could not verify Passport ownership on Base." };
    }
    if (balance === 0n)
      return { ok: false as const, error: "An ORVEX Passport is required to claim Point." };

    const { data: claim, error } = await supabaseAdmin.rpc("claim_nft_point", {
      p_wallet_address: wallet,
    });
    if (error) {
      if (error.message.includes("COOLDOWN_ACTIVE")) {
        return {
          ok: false as const,
          error: "A Point claim was already made in the last 24 hours.",
        };
      }
      throw new Error("Could not save the Point claim.");
    }

    const result = claim[0];
    return {
      ok: true as const,
      balance: {
        totalPoints: Number(result.total_points),
        lastClaimAt: result.last_claim_at,
        lastClaimAmount: Number(result.points_awarded),
      },
    };
  });

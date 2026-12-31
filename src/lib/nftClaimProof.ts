export function createPassportProof(wallet: string, purpose: "admin" | "og") {
  return [
    purpose === "admin"
      ? "ORVEX Passport private claim registry access"
      : "ORVEX Passport OG status check",
    `Wallet: ${wallet.toLowerCase()}`,
    `Issued At: ${Date.now()}`,
    `Nonce: ${crypto.randomUUID()}`,
  ].join("\n");
}

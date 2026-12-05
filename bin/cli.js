#!/usr/bin/env node
import { startStdioMcp, runBootstrapWalletCli, printCliHelp } from "../index.js";

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  printCliHelp();
  process.exit(0);
}
if (argv.includes("--bootstrap-wallet") || argv.includes("bootstrap-wallet")) {
  const walletPathIdx = argv.indexOf("--wallet-path");
  const walletPath = walletPathIdx >= 0 && argv[walletPathIdx + 1] ? argv[walletPathIdx + 1] : undefined;
  const force = argv.includes("--force");
  const offline = argv.includes("--offline");
  runBootstrapWalletCli({ walletPath, force, offline }).catch((err) => {
    console.error("[withsilex/x402-mcp] Bootstrap error:", err && err.message ? err.message : err);
    process.exit(1);
  });
} else {
  startStdioMcp().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

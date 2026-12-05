# Security Policy — `@withsilex/x402-mcp`

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.8.x` | Yes (active security & dependency maintenance) |
| `< 1.8.0` | No — please upgrade to the latest `1.8.x` release |

## Non-Custodial Architecture (`FinCEN FIN-2019-G001`)

- `@withsilex/x402-mcp` is a 100% local, non-custodial stdio MCP client and signer.
- Any Nano (`$XNO`) private key (`NANO_PRIVATE_KEY` or `~/.withsilex/agent-wallet.json`, created with `0600` permissions) stays strictly on the local machine in user RAM and is **never** transmitted to With Silex servers.
- All automated spend requests enforce the explicit `SILEX_MAX_AUTO_USD` / `maxUsd` per-call ceiling and validate target URLs strictly against `https://withsilex.com` and `https://*.withsilex.com`.

## Reporting a Vulnerability

Please report security vulnerabilities responsibly via either channel:

- **Email:** `contact@withsilex.com` (subject prefix: `[SECURITY] @withsilex/x402-mcp`)
- **RFC 9116 Security Policy:** `https://withsilex.com/.well-known/security.txt`
- **GitHub Private Security Advisories:** `https://github.com/WithSilex/x402-mcp/security/advisories/new`

Please do **not** open public GitHub issues for undisclosed vulnerabilities.

### Response & Disclosure Commitment

- **Initial acknowledgment:** within 24 hours.
- **Triage & severity assessment:** within 72 hours.
- **Coordinated disclosure:** we work with reporters to ship a patched release with npm SLSA provenance (`npm publish --provenance`) before public advisory publication.

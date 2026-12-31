# Kiro CLI usage for Paseo

Show the signed-in Kiro account's monthly credits, remaining balance, reset date and overages in Paseo Usage. This is account usage, not a per-session token count.

## Install on the daemon host

Tested on Linux with Paseo 0.23.2, Node.js 22 and Kiro CLI 3.14.0, using an IAM Identity Center login. Requires a signed-in `~/.local/bin/kiro-cli` under the daemon user.

```sh
git clone https://github.com/KINGFIOX/paseo-kiro-usage.git
paseo plugin install "$PWD/paseo-kiro-usage"
paseo usage inspect kiro:default --refresh
```

## How it works

The plugin reads the access token and profile ARN that Kiro CLI stores in `~/.local/share/kiro-cli/data.sqlite3`, opening the database read-only. It calls the same `AmazonCodeWhispererService.GetUsageLimits` operation that Kiro CLI uses for `/usage`, at `https://q.<region>.amazonaws.com/`. The request does not consume credits.

The plugin never writes credentials. When the access token is within a minute of expiry, or the API rejects it, the plugin runs `kiro-cli whoami` so Kiro CLI refreshes and saves its own token, then retries once. If that fails, run `kiro-cli login`.

`GetUsageLimits` is an undocumented AWS API and may change. Requests use the daemon's proxy environment, like other Paseo usage sources.

Anyone with access to the host's Paseo usage reports may see the plan and balances.

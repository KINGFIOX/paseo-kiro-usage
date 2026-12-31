# Kiro CLI usage for Paseo

Show the signed-in Kiro account's monthly credits, remaining balance, reset date and overages in Paseo Usage. This is account usage, not a per-session token count.

## Install on the daemon host

Tested on Linux with Paseo 0.23.2 and Kiro CLI 3.14.0. Requires `/usr/bin/tmux`, `/usr/bin/timeout` and a signed-in `~/.local/bin/kiro-cli` under the daemon user.

```sh
git clone https://github.com/KINGFIOX/paseo-kiro-usage.git
paseo plugin install "$PWD/paseo-kiro-usage"
paseo usage inspect kiro:default --refresh
```

The plugin opens Kiro in a temporary workspace with a dedicated tmux socket, sends `/usage` at the interactive prompt, then removes the workspace. It relies on the English V3 interface. If a refresh fails, check `/usage` interactively. The reset date is displayed as midnight UTC because Kiro reports only a date.

The plugin uses the existing CLI login. Anyone with access to the host's Paseo usage reports may see the plan and balances.

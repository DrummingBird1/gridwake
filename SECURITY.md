# Security policy

## Reporting a vulnerability

Please do not publish details of a vulnerability in a public issue.

Report it privately on GitHub: open the [Security tab](https://github.com/solvaris-studio/gridwake/security) of this repository and choose "Report a vulnerability". Include the browser and its version, the steps to reproduce, and what an attacker could do.

This is a one-person project, so there is no guaranteed response time.

## What is in scope

Gridwake is a static browser game with no server, accounts or network requests of its own (see [PRIVACY.md](PRIVACY.md)). The most useful reports are about:

- a save file that does something harmful when it is imported,
- script injection in the page,
- the build, its dependencies or the deployment workflow.

## Supported versions

Fixes go into the `main` branch and the live site. Older versions are not patched.

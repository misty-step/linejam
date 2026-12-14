# Linejam

See [CONTRIBUTING.md](CONTRIBUTING.md) for changes and [operations](docs/operations.md) for releases.

- Keep the `LinejamBackend` export and `linejam-backend-v1` migration tag. Removing either can delete historical player data on deploy.
- Rotating `GUEST_TOKEN_SECRET` cuts guests off from their seats and archives.
- The CLI prints guest credentials to stderr. Keep them out of logs.

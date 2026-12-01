# Pi adapter ownership

The README owns configuration, trust, supported behavior, example, and verification commands. Keep the public surface to the configured provider and options; use the public Octo SDK and pinned Pi SDK APIs. Do not add a CLI, default credentials, ambient resource discovery, or host-history replay. Failed or uncertain execution must not advance the branch tip.

Use the real Pi session and upstream offline model for integration tests; keep controlled lifecycle doubles in unit tests. Do not require a live account, network access, or a developer's Pi configuration for acceptance.

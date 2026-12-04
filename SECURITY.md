# Security

depsize only reads: it lists directories, reads `package.json` files and file sizes inside your project, and never runs package code. The only command that uses the network is `depsize add`, which reads package metadata (and, for old packages, tarballs) from the npm registry; nothing is written to your project.

## Reporting a vulnerability

Please report security problems privately through [GitHub's private vulnerability reporting](https://github.com/depsize/depsize/security/advisories/new), not in a public issue. You will get a reply within a few days.

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.x     | ✅        |

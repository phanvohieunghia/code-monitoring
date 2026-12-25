# Development

## Try it out

Open the repo in VS Code and press `F5`, or:

```bash
code --extensionDevelopmentPath="$PWD" /path/to/folder
```

## Test

```bash
npm test
```

## Package

```bash
npx --yes @vscode/vsce package --allow-missing-repository --skip-license
```

## Release

Bump `version` in `package.json`, commit, then push a matching tag:

```bash
git tag v0.1.2 && git push origin main v0.1.2
```

The `.github/workflows/publish.yml` workflow needs a Trusted Publishing policy on the publisher page that points to this repository and the file `publish.yml`.

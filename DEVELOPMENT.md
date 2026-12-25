# Phát triển

## Chạy thử

Mở repo bằng VS Code rồi bấm `F5`, hoặc:

```bash
code --extensionDevelopmentPath="$PWD" /đường/dẫn/folder
```

## Test

```bash
npm test
```

## Đóng gói

```bash
npx --yes @vscode/vsce package --allow-missing-repository --skip-license
```

## Phát hành

Tăng `version` trong `package.json`, commit, rồi đẩy tag cùng số:

```bash
git tag v0.1.2 && git push origin main v0.1.2
```

Workflow `.github/workflows/publish.yml` cần một policy Trusted Publishing trên trang publisher, trỏ tới repo này và file `publish.yml`.

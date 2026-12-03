# `ai-loop-workflows` — Autonomous Loop Engineering Hub

GitHub Projects v2（カンバン）と GitHub Actions、**Claude Code** を組み合わせ、**「Issue事前調査 → 低リスク自動実装 → 実差分リスク再評価 → 人間Approveによる自動Release＆疎通検証 → 次期改善Issueの自動起票」** を別リポジトリから再利用可能（Reusable Workflows）な形で提供するループエンジニアリング基盤です。

---

## リポジトリ構成

```text
ai-loop-workflows/
├── actions/
│   ├── project-sync/                        # Issue排他ラベル ⇔ GitHub Projects v2 GraphQL 同期エンジン
│   └── guardrail-check/                     # 保護パス・行数上限・既存テスト削除検知エンジン
├── .github/workflows/                       # (※初回マージ前後で workflows-staged/ から移動)
│   ├── reusable-01-spec-writer.yml          # [Backlog] 事前調査・仕様策定・初期Impact/Severity判定
│   ├── reusable-02-implementer.yml          # [Inprogress] 低影響タスク自動実装・PR作成・Review移動
│   ├── reusable-03-review-gate.yml          # [Review] CI検証・ガードレール・実差分リスク再評価
│   ├── reusable-04-approve-release.yml      # [Review -> Release] 人間Approve検知・自動Squash Merge
│   └── reusable-05-deploy-and-loop.yml      # [Release -> Done -> Backlog] デプロイ疎通検証・次Issue自動起票
├── examples/magigyaguchan/                  # mamepone/magigyaguchan 側導入リファレンスキット
└── tests/
    └── guardrail-check.test.mjs             # ガードレール判定エンジンの単体テスト
```

---

## クイックセットアップ手順（`mamepone/magigyaguchan` への導入）

### Step 1: GitHub Projects v2（カンバン）の準備
1. GitHub 上で新規 Project（Board ビュー）を作成し、URL 末尾の番号（例: `https://github.com/users/mamepone/projects/3` → `3`）を控えます。
2. Project Settings で以下の3つの **Single Select** フィールドを用意します：
   - `Status`: `Backlog`, `Inprogress`, `Review`, `Release`, `Done`
   - `Impact`: `Low`, `Medium`, `High`
   - `Severity`: `Low`, `Medium`, `High`

### Step 2: `magigyaguchan` 側の Secrets / Variables / ラベル設定
1. `mamepone/magigyaguchan` の **Settings > Secrets and variables > Actions** に以下を設定：
   - **Secrets**:
     - `ANTHROPIC_API_KEY`: Claude Code 用 API キー
     - `PROJECT_PAT`: `repo`, `workflow`, `project` スコープを持つ Personal Access Token (Classic 推奨)
     - （任意・実サーバーSSHデプロイを使う場合のみ）`DEPLOY_SSH_HOST`, `DEPLOY_SSH_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_SSH_COMMAND`
   - **Variables**:
     - `PROJECT_NUMBER`: Step 1 で控えた Project 番号
2. ラベル初期化スクリプトを実行します：

```bash
GH_TOKEN=<YOUR_PAT> ./examples/magigyaguchan/.github/scripts/setup-labels.sh mamepone/magigyaguchan
```

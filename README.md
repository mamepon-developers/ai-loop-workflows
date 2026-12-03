# `ai-loop-workflows` — Modular Autonomous Loop Engineering Hub

GitHub Projects v2（カンバン）× GitHub Actions × **Claude Code** を組み合わせ、**「Issue事前調査 → 低リスク自動実装 → 実差分リスク再評価 → 人間Approveによる自動Release＆疎通検証 → 次期改善Issueの自動起票」** を提供する再利用可能（Reusable Workflows）基盤です。

見通しと保守性・単体テスト容易性を高めるため、**オーケストレーション（YAML）・ステージ実行（UseCase）・判定ロジック（Policy）・プロンプト（Markdown）・出力テンプレート（Markdown）・外部I/Oアダプタ（Core）** の6層に責務を完全分離しています。

---

## モジュール・レイヤー構成

```text
ai-loop-workflows/
├── .github/workflows/                       # [1. Workflow Layer] 宣言的オーケストレーションのみ (各65〜80行)
│   ├── reusable-01-spec-writer.yml          # Stage 01 起動ラッパ
│   ├── reusable-02-implementer.yml          # Stage 02 起動ラッパ
│   ├── reusable-03-review-gate.yml          # Stage 03 起動ラッパ
│   ├── reusable-04-approve-release.yml      # Stage 04 起動ラッパ
│   └── reusable-05-deploy-and-loop.yml      # Stage 05 起動ラッパ
│
├── src/
│   ├── stages/                              # [2. Stage UseCases] カンバン各レーンの進行シナリオ
│   │   ├── 01-write-spec.mjs                # Backlog: 事前調査・仕様策定・初期リスク反映
│   │   ├── 02-implement.mjs                 # Inprogress: Eligibility確認・実装・品質検証・PR作成
│   │   ├── 03-evaluate-gate.mjs             # Review: CI・機械ガードレール・AI差分監査・Gate判定
│   │   ├── 04-promote-release.mjs           # Approve -> Release: 昇格判定・自動 Squash Merge
│   │   └── 05-deploy-and-discover.mjs       # Release -> Done & Loop: スモーク検証・次期Issue起票
│   │
│   ├── policies/                            # [3. Policy Layer] 副作用ゼロの純粋判定関数 (単体テスト対象)
│   │   ├── risk-policy.mjs                  # Gate 1/2/3 の合否判定・ループ起票クォータ判定
│   │   └── diff-guardrail-policy.mjs        # 保護パスGlob・ファイル数/行数上限・既存テスト削除検知
│   │
│   └── core/                                # [4. Core Adapter Layer] 共通インフラ抽象基盤
│       ├── config-loader.mjs                # ai-loop.config.json ローダ & デフォルト正規化
│       ├── template-engine.mjs              # 1パス安全プレースホルダ描画エンジン
│       ├── claude-runner.mjs                # Claude Code CLI 実行 & JSON 構造化抽出アダプタ
│       ├── github-client.mjs                # GitHub REST / GraphQL (Projects v2) クライアント
│       ├── shell-runner.mjs                 # Corepack / 品質ゲート / Git 実行ヘルパ
│       └── paths.mjs                        # エンジンルート解決
│
├── prompts/                                 # [5. Prompt Layer] AI 指示プロンプト定義 (コードから完全分離)
│   ├── spec-writer.md
│   ├── implementer.md
│   ├── review-judge.md
│   └── issue-discoverer.md
│
├── templates/                               # [6. Presentation Layer] Issue / PR 投稿用 Markdown テンプレート
│   ├── issue-spec-body.md
│   ├── pr-body.md
│   └── review-gate-comment.md
│
├── actions/                                 # 単体利用も可能な Composite Actions
│   ├── project-sync/
│   └── guardrail-check/
│
└── tests/                                   # Node 標準テストランナー (`npm test`)
    ├── guardrail-check.test.mjs
    ├── risk-policy.test.mjs
    └── template-and-parser.test.mjs
```

---

## ローカル単体テストの実行

```bash
npm test
```
